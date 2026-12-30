import { FRAMES, RULES, VOTES, latest, fromKraken, context, braked } from './signals.js';
import { loadWalls, LV } from './levels.js';
import { upcoming } from './calendar.js';

// Schwellen fuer die Texte oben. Hier anpassen, wenn du anders einordnen willst.
const LIMITS = {
  fundingHot: 0.0003,   // 0,03 % je 8 h: Longs zahlen auffaellig viel
  fundingFlat: 0.00005, // +/- 0,005 %: praktisch ausgeglichen
  fearLow: 25, fearHigh: 75,
};
const NAMES = { binance: 'Binance', bybit: 'Bybit', okx: 'OKX', bitget: 'Bitget', deribit: 'Deribit', hyperliquid: 'Hyperliquid' };
const DAY = 864e5, H = 36e5, H4 = 4 * H;
// Zonen des Fear & Greed Index: ab diesem Wert gilt der Name
const ZONES = [[0, 'Extreme Angst'], [LIMITS.fearLow, 'Angst'], [47, 'Neutral'], [55, 'Gier'], [LIMITS.fearHigh + 1, 'Extreme Gier']];
const zone = v => ZONES.findLastIndex(z => v >= z[0]);

const $ = s => document.querySelector(s);
const nf = (d, o = {}) => new Intl.NumberFormat('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d, ...o });
const sign = { signDisplay: 'exceptZero' };
const usd = v => nf(0).format(v) + ' $';
const pct = (v, d = 4) => nf(d, sign).format(v * 100) + ' %';
const mio = v => Math.abs(v) >= 1e9 ? nf(2, sign).format(v / 1e9) + ' Mrd. $' : nf(0, sign).format(v / 1e6) + ' Mio. $';
const big = v => v >= 1e12 ? nf(2).format(v / 1e12) + ' Bio. $' : nf(1).format(v / 1e9) + ' Mrd. $';
const dkey = ms => new Date(ms).toISOString().slice(0, 10);
const dfmt = (k, o = { day: 'numeric', month: 'short' }) => new Date(k + 'T12:00:00Z').toLocaleDateString('de-DE', { ...o, timeZone: 'UTC' });
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const svg = (tag, attrs = {}, text) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text !== undefined) e.textContent = text;
  return e;
};

let back = null, cal = null, data, live = { funding: {}, price: null, fng: null, market: null, walls: null, signals: {} }, range = 90, cursor = null, S = {};
try { range = [30, 90, 180].includes(+localStorage.range) ? +localStorage.range : 90; } catch {}

// ---------- Live-Werte direkt aus dem Browser ----------
// Binance und Bybit sperren US-Server; direkt fragt sie daher nur dein Browser ab.
async function j(url, body) {
  const o = { signal: AbortSignal.timeout(9000), cache: 'no-store' };
  if (body) Object.assign(o, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const r = await fetch(url, o);
  if (!r.ok) throw new Error(r.status);
  return r.json();
}
const LIVE = {
  binance: async () => (await j('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT')).lastFundingRate,
  bybit: async () => { const t = (await j('https://api.bybit.com/v5/market/tickers?category=linear&symbol=BTCUSDT')).result.list[0]; return t.fundingRate * 8 / (Number(t.fundingIntervalHour) || 8); },
  okx: async () => { const c = (await j('https://www.okx.com/api/v5/public/funding-rate?instId=BTC-USDT-SWAP')).data[0]; return c.fundingRate * 8 / ((c.nextFundingTime - c.fundingTime) / H || 8); },
  bitget: async () => { const c = (await j('https://api.bitget.com/api/v2/mix/market/current-fund-rate?symbol=BTCUSDT&productType=usdt-futures')).data[0]; return c.fundingRate * 8 / (Number(c.fundingRateInterval) || 8); },
  deribit: async () => (await j('https://www.deribit.com/api/v2/public/ticker?instrument_name=BTC-PERPETUAL')).result.funding_8h,
  hyperliquid: async () => { const [m, c] = await j('https://api.hyperliquid.xyz/info', { type: 'metaAndAssetCtxs' }); return c[m.universe.findIndex(a => a.name === 'BTC')].funding * 8; },
};
async function refreshLive() {
  const jobs = Object.entries(LIVE).map(async ([k, fn]) => {
    const r = Number(await fn());
    if (Number.isFinite(r)) live.funding[k] = { rate: r, at: Date.now() };
  });
  jobs.push((async () => {
    const t = Object.values((await j('https://api.kraken.com/0/public/Ticker?pair=XBTUSD')).result)[0];
    if (Number(t.c[0]) > 0) live.price = Number(t.c[0]);
  })(), (async () => {
    const f = (await j('https://api.alternative.me/fng/?limit=1')).data[0];
    live.fng = [dkey(f.timestamp * 1000), Number(f.value)];
  })(), (async () => {
    let m;
    try {
      const d = (await j('https://api.alternative.me/v2/ticker/bitcoin/')).data['1'];
      m = { volume: Number(d.quotes.USD.volume_24h), supply: Number(d.circulating_supply), src: 'Alternative.me' };
    } catch {
      const d = (await j('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd&include_market_cap=true&include_24hr_vol=true')).bitcoin;
      m = { volume: d.usd_24h_vol, supply: d.usd_market_cap / d.usd, src: 'CoinGecko' };
    }
    if (m.volume > 0 && m.supply > 0) live.market = { ...m, at: Date.now() };
  })());
  await Promise.allSettled(jobs);
  // Klappt der direkte Abruf nicht, kommen Binance und Bybit ueber Hyperliquid.
  const old = ['binance', 'bybit'].filter(k => !(Date.now() - live.funding[k]?.at < 60e3));
  if (old.length) try {
    const v = new Map((await j('https://api.hyperliquid.xyz/info', { type: 'predictedFundings' })).find(x => x[0] === 'BTC')[1]);
    for (const k of old) {
      const d = v.get({ binance: 'BinPerp', bybit: 'BybitPerp' }[k]);
      if (d && Number.isFinite(parseFloat(d.fundingRate))) live.funding[k] = { rate: d.fundingRate * 8 / (Number(d.fundingIntervalHours) || 8), at: Date.now(), via: true };
    }
  } catch {}
  render();
}

// Kerzen fuer die Ampel: nur neu laden, wenn eine Kerze abgeschlossen ist.
let ampBusy = false;
async function refreshSignals() {
  if (ampBusy) return;
  ampBusy = true;
  try {
    for (const f of FRAMES) {
      const have = signal(f);
      if (have && Date.now() < have.at + f.min * 60e3 + 5e3) continue;
      try {
        const r = await j(`https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=${f.min}`);
        if (r.error?.length) throw new Error(r.error[0]);
        live.signals[f.id] = latest(fromKraken(Object.entries(r.result).find(([k]) => k !== 'last')[1], f.min, Date.now()), f.min);
        ampel();
      } catch {}
      await new Promise(z => setTimeout(z, 1200));
    }
  } finally { ampBusy = false; }
}
const signal = f => [live.signals[f.id], data.signals?.[f.id]].filter(Boolean).sort((a, b) => b.at - a.at)[0];

// ---------- Wirtschaftskalender ----------
function until(ms) {
  if (ms <= 0) return 'gerade veröffentlicht';
  const h = ms / H;
  return h < 1 ? `in ${Math.max(1, Math.round(ms / 60e3))} Min.` : h < 48 ? `in ${Math.round(h)} Std.` : `in ${Math.round(h / 24)} Tagen`;
}
function calendar() {
  const warn = $('#ampCal');
  if (!cal) { warn.hidden = true; return $('#cal').replaceChildren(el('li', { textContent: 'Kalender nicht verfügbar.' })); }
  const now = Date.now(), ev = upcoming(cal, data.ff, now), d = e => new Date(e.t);
  const li = e => el('li', {},
    el('span', { className: 'when' }, el('b', { textContent: d(e).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' }) }), d(e).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })),
    el('span', { className: 'what', textContent: `${e.land}: ${e.name}` }),
    el('span', { className: 'sub', textContent: `${until(e.t - now).replace(/^./, c => c.toUpperCase())}. ` + (e.forecast || e.previous ? `Erwartet ${e.forecast || '–'}, zuvor ${e.previous || '–'}.` : `${e.info}.`) + (e.moved ? ' Termin wurde verschoben.' : '') }));
  $('#cal').replaceChildren(...(ev.length ? ev.slice(0, 5).map(li) : [el('li', { textContent: 'Keine Termine mehr hinterlegt.' })]));
  $('#calAll').replaceChildren(...ev.slice(5).map(li)); $('#calMore').hidden = ev.length <= 5;
  const n = ev.find(e => e.t - now < DAY);
  warn.hidden = !n;
  if (n) warn.textContent = `${n.land}: ${n.name} ${until(n.t - now)}. Rund um solche Termine kann der Kurs stark springen, die Ampel weiß davon nichts.`;
}

// ---------- Kursmarken ----------
let lvTry = 0, lvErr = '';
async function refreshLevels() {
  const cur = [...S.price].sort().at(-1)?.[1];
  if (!cur || Date.now() - lvTry < 14 * 60e3) return; // das Coinbase-Orderbuch ist gross
  lvTry = Date.now();
  try {
    const w = await loadWalls(j, cur);
    // Mit nur einem Orderbuch ist der gespeicherte Stand aussagekraeftiger
    if (w.fails.length) throw new Error(w.fails.join(', '));
    live.walls = w; lvErr = '';
  } catch (e) { lvErr = e.message; }
  levels();
}
function levels() {
  const cur = [...S.price].sort().at(-1)?.[1], fresh = x => x && Date.now() - x.at < 6 * H;
  const W = [live.walls, data.walls].filter(fresh).sort((a, b) => b.at - a.at)[0], Q = fresh(data.liq) ? data.liq : null;
  if (!cur || !(W || Q)) {
    $('#levels').replaceChildren(); $('#lvInfo').textContent = '';
    return $('#lvNote').textContent = 'Keine aktuellen Kursmarken.';
  }
  const L = { list: [...(W?.list || []), ...(Q?.list || [])] }, uhr = x => new Date(x.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr';
  // Marken, die der Kurs seit der Abfrage passiert hat, gelten nicht mehr
  const ok = L.list.filter(l => (l.side === 'ask' || l.side === 'short' ? l.price > cur : l.price < cur));
  const max = t => Math.max(...ok.filter(l => l.type === t).map(l => l.usd)), mx = { order: max('order'), liq: max('liq') };
  const txt = l => l.type === 'order' ? `${l.side === 'ask' ? 'Verkaufsorders' : 'Kauforders'} ${nf(1).format(l.usd / 1e6)} Mio. $`
    : `${l.side === 'short' ? 'Short' : 'Long'}-Liquidationen, ${['schwach', 'mittel', 'stark'][Math.min(2, Math.floor(l.usd / mx.liq * 3))]} (geschätzt)`;
  const li = l => {
    const i = el('i'); i.style.width = `${l.usd / mx[l.type] * 100}%`;
    return el('li', { className: `${l.type} ${l.side}` }, el('b', { textContent: usd(l.price) }), el('span', { textContent: txt(l) }), el('span', { className: 'd', textContent: pct(l.price / cur - 1, 1) }), el('span', { className: 'bw', ariaHidden: 'true' }, i));
  };
  const s = [...ok].sort((a, b) => b.price - a.price), up = s.filter(l => l.price > cur), dn = s.filter(l => l.price <= cur);
  $('#levels').replaceChildren(...up.map(li), el('li', { className: 'now' }, el('b', { textContent: usd(cur) }), el('span', { textContent: 'Kurs jetzt' }), el('span', { className: 'd' })), ...dn.map(li));
  $('#lvNote').textContent = `Größte Orders und Liquidationszonen bis ${nf(0).format(LV.range * 100)} % vom Kurs. ${[W && `Orders von ${uhr(W)}`, Q && `Liquidationen von ${uhr(Q)}`].filter(Boolean).join(', ')}.`;
  $('#lvInfo').textContent = `Orders: Spot-Orderbücher von ${W ? W.books.join(' und ') : '–'}. Sie können jederzeit gelöscht werden. Liquidationen: Schätzung aus dem Open Interest von OKX der letzten 30 Tage und angenommenen Hebeln von 10- bis 100-fach. Echte Liquidationspreise veröffentlicht keine Börse.${lvErr ? ` Live-Abruf der Orders nicht möglich (${lvErr}), gezeigt wird der gespeicherte Stand.` : ''}`;
}

// ---------- Handelsampel ----------
const DIR = { 1: 'Long', 0: 'neutral', '-1': 'Short' };
function ampel() {
  const rates = Object.values(S.now).map(x => x.rate), e = [...S.etf].sort().slice(-5), g = [...S.fng].sort().at(-1);
  const ctx = context({ funding: rates.length ? mean(rates) : null, etf5: e.length === 5 ? e.reduce((s, x) => s + x[1], 0) : null, fng: g?.[1],
    der: [data.der].find(d => d && Date.now() - d.at < 6 * H), chg24: signal(FRAMES[1])?.chg24 });
  const st = FRAMES.map(f => {
    const s = signal(f);
    if (!s || Date.now() > s.at + 2 * f.min * 60e3) return { f, s: null };
    const b = braked(s.light, ctx);
    return { f, s, b, light: b ? 0 : s.light };
  });
  const openIds = [...document.querySelectorAll('#ampel details[open]')].map(d => d.dataset.id);
  $('#ampel').replaceChildren(...st.map(({ f, s, b, light }, i) => {
    const lamp = el('span', { className: 'lamp', ariaHidden: 'true' }, ...[[-1, 'z0'], [0, 'z2'], [1, 'z4']].map(([v, c]) => el('i', { className: s && v === light ? `on ${c}` : '' })));
    const row = el('details', { open: openIds.includes(f.id) }); row.dataset.id = f.id;
    let sub = 'Wird geladen …';
    if (s) {
      const higher = st.slice(i + 1).find(x => x.s && x.s.light === -light && light);
      const n = s.votes.slice(0, RULES.core).filter(v => v === Math.sign(s.sum)).length;
      sub = b ? `Technik sagt ${DIR[s.light]}, das Umfeld spricht dagegen`
        : light ? `${n} von ${RULES.core} Signalen für ${DIR[light]}` + (higher ? `, aber gegen den Trend auf ${higher.f.name}` : '')
        : s.sum ? `Leichte Tendenz ${DIR[Math.sign(s.sum)]}, zu wenig für ein Signal` : 'Signale heben sich auf';
      if (light === 1 && s.rsi > RULES.rsiHot) sub += '. Überkauft, der Einstieg wäre spät';
      if (light === -1 && s.rsi < RULES.rsiCold) sub += '. Überverkauft, der Einstieg wäre spät';
    }
    const bt = back?.frames?.[f.id];
    if (s && light && bt && (bt.ret < -.1 || (light < 0 ? bt.short : bt.long) < -.1)) sub += `. Vorsicht: ${bt.ret < -.1 ? 'Diese Ebene' : DIR[light] + ' auf dieser Ebene'} war im Rückblick verlustreich`;
    row.append(el('summary', {}, lamp, el('b', { className: 'tf', textContent: f.name }), el('span', { className: 'sig', textContent: !s ? '–' : { 1: 'LONG', 0: 'ABWARTEN', '-1': 'SHORT' }[light] }), el('span', { className: 'sub', textContent: sub })));
    if (s) {
      const li = (a, c) => el('li', {}, el('span', { textContent: a }), el('span', { textContent: c }));
      const time = t => new Date(t).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
      const extra = [li('Übliche Schwankung je Kerze (ATR)', usd(s.atr))];
      if (light) extra.push(li(`Stop-Orientierung (${RULES.stopAtr} × ATR)`, usd(s.close - light * RULES.stopAtr * s.atr)));
      extra.push(li('Nächste Prüfung', time(s.at + f.min * 60e3) + ' Uhr'));
      const vote = (v, k) => li(v + (k === 3 ? ` (${nf(0).format(s.rsi)})` : k === 6 ? ` ${nf(0).format(s.adx)}` : ''), DIR[s.votes[k]]), all = VOTES.map(vote);
      row.append(el('ul', {}, ...all.slice(0, RULES.core)), el('p', { className: 'xh', textContent: 'Zusatzinfo, zählt nicht für die Farbe' }), el('ul', {}, ...all.slice(RULES.core)),
        el('p', { className: 'xh', textContent: 'Für die Planung' }), el('ul', {}, ...extra), backInfo(f));
    }
    return row;
  }));
  const ok = st.filter(x => x.s), L = ok.filter(x => x.light > 0).length, K = ok.filter(x => x.light < 0).length;
  $('#ampSum').textContent = !ok.length ? 'Signale werden geladen …'
    : L > K && L >= 3 ? `Überwiegend Long: ${L} von ${ok.length} Zeitebenen.` : K > L && K >= 3 ? `Überwiegend Short: ${K} von ${ok.length} Zeitebenen.`
    : !L && !K ? 'Kein klares Signal auf allen Zeitebenen.' : `Uneinheitlich: ${L}-mal Long, ${K}-mal Short, ${ok.length - L - K}-mal Abwarten.`;
  $('#umfeld').replaceChildren(el('h3', { textContent: 'Umfeld' }), el('ul', {}, ...ctx.map(c => el('li', {}, el('span', { textContent: c.name + ctxVal(c) }), el('span', { textContent: c.dir ? `spricht für ${DIR[c.dir]}` : 'neutral' })))));
  $('#ampNote').textContent = 'Tippe auf eine Zeitebene für Details und den Rückblick. Es zählen nur abgeschlossene Kerzen. Sprechen unterm Strich drei Umfeld-Werte gegen ein Signal, springt es auf Gelb.';
}
const ctxVal = c => c.name === 'Open Interest' ? ` (24 h ${pct(c.val, 1)})` : c.name === 'Long/Short-Verhältnis' ? ` (${nf(2).format(c.val)})` : c.name === 'Kaufdruck' ? ` (${nf(1).format(c.val * 100)} % Käufe, 24 h)` : '';
function backInfo(f) {
  const b = back?.frames?.[f.id];
  if (!b) return '';
  const p = v => nf(0, sign).format(v * 100) + ' %', y = Math.round((b.to - b.from) / (365.25 * DAY));
  const verdict = b.ret < -.1 ? 'Nach Kosten klar verlustreich, taugt allein nicht zum Handeln.' : b.ret < .1 ? 'Nach Kosten etwa null.' : b.ret > b.hold ? 'Nach Kosten besser als einfaches Halten.' : 'Im Plus, aber schlechter als einfaches Halten.';
  return el('p', { className: 'bt', textContent: `Rückblick ${y} ${y === 1 ? 'Jahr' : 'Jahre'}: ${p(b.ret)} nach Kosten, einfaches Halten ${p(b.hold)}. ${verdict} ${b.trades} Trades, davon ${nf(0).format(b.wins / b.trades * 100)} % im Plus, größter Rückgang ${p(b.maxdd)}. Vor Kosten brachten Long-Signale ${p(b.long)}, Short-Signale ${p(b.short)}. In der jüngeren Hälfte ${p(b.h2)}, Halten ${p(b.hold2)}.` });
}

// ---------- Aufbereitung ----------
function prepare() {
  const price = new Map(data.price), fng = new Map(data.fng), etf = new Map(data.etf.days), funding = new Map();
  if (live.price) price.set(dkey(Date.now()), live.price);
  if (live.fng) fng.set(...live.fng);
  const per = new Map();
  for (const rows of Object.values(data.funding)) for (const [d, v] of rows) per.set(d, [...(per.get(d) || []), v]);
  for (const [d, a] of per) funding.set(d, mean(a));
  const last = [...price.keys(), ...fng.keys(), ...funding.keys()].sort().at(-1) || dkey(Date.now());
  const end = Date.parse(last);
  const days = Array.from({ length: range }, (_, i) => dkey(end - (range - 1 - i) * DAY));
  const now = { ...data.fundingNow };
  for (const k in live.funding) now[k] = { ...live.funding[k], live: true };
  // Gespeicherte Raten, die aelter als ein Tag sind, zaehlen nicht mehr als aktuell.
  for (const k in now) if (Date.now() - now[k].at > DAY) delete now[k];
  return { price, fng, etf, funding, days, now };
}

function readings() {
  const rates = Object.values(S.now).map(x => x.rate), out = [];
  if (rates.length) {
    const r = mean(rates), { fundingHot: hot, fundingFlat: flat } = LIMITS;
    const t = r >= hot ? 'Longs zahlen auffällig viel. Der Markt ist einseitig long gehebelt.'
      : r > flat ? 'Longs zahlen an Shorts, in üblichem Rahmen.'
      : r >= -flat ? 'Nahezu ausgeglichen, keine Seite zahlt nennenswert.'
      : r > -hot ? 'Shorts zahlen an Longs. Die Mehrheit ist eher short positioniert.'
      : 'Shorts zahlen auffällig viel. Der Markt ist einseitig short gehebelt.';
    out.push(['Funding Rate', pct(r), `${t} Mittel aus ${rates.length} ${rates.length === 1 ? 'Börse' : 'Börsen'}, je 8 h.`]);
  } else out.push(['Funding Rate', '–', 'Keine aktuellen Werte.']);

  const e = [...S.etf].sort();
  if (e.length) {
    const [d, v] = e.at(-1), five = e.slice(-5).reduce((s, x) => s + x[1], 0);
    let n = 0; while (n < e.length && Math.sign(e.at(-1 - n)[1]) === Math.sign(v)) n++;
    const run = n > 1 && v ? ` ${n} Handelstage in Folge ${v > 0 ? 'Zuflüsse' : 'Abflüsse'}.` : '';
    out.push(['ETF-Flows', mio(v), `${dfmt(d)}, alle US-Spot-ETFs. Letzte ${Math.min(5, e.length)} Handelstage: ${mio(five)}.${run}`]);
  } else out.push(['ETF-Flows', '–', 'Noch nicht eingerichtet. Wie es geht, steht unten im ETF-Feld.']);

  $('#readings').replaceChildren(...out.map(([a, b, c]) => el('div', {}, el('dt', { textContent: a }), el('dd', { className: 'v', textContent: b }), el('dd', { className: 't', textContent: c }))));
}

// ---------- Fear & Greed als Tacho ----------
function gauge() {
  const f = [...S.fng].sort(), root = $('#gauge');
  if (!f.length) return root.replaceChildren(el('p', { className: 'empty', textContent: 'Keine Daten.' }));
  const [d, v] = f.at(-1), z = zone(v), cx = 170, cy = 164, r = 130;
  const pt = (val, rad) => { const a = Math.PI * (1 - val / 100); return [cx + rad * Math.cos(a), cy - rad * Math.sin(a)].map(n => n.toFixed(1)); };
  const s = svg('svg', { viewBox: '0 0 340 196', role: 'img', 'aria-label': `Fear & Greed Index: ${v} von 100, ${ZONES[z][1]}` });
  ZONES.forEach(([from], i) => {
    const to = ZONES[i + 1]?.[0] ?? 100, a = pt(from + (i ? .5 : 0), r), b = pt(to - (i < 4 ? .5 : 0), r);
    s.append(svg('path', { d: `M${a}A${r} ${r} 0 0 1 ${b}`, class: `arc z${i}${i === z ? '' : ' off'}` }));
  });
  const [x1, y1] = pt(v, r - 34), [x2, y2] = pt(v, r + 14);
  s.append(svg('line', { x1, y1, x2, y2, class: 'needle' }),
    svg('text', { x: cx, y: 142, 'text-anchor': 'middle', class: 'num' }, v), svg('text', { x: cx, y: 168, 'text-anchor': 'middle', class: 'zone' }, ZONES[z][1]),
    svg('text', { x: cx - r, y: 184, 'text-anchor': 'middle' }, '0 Angst'), svg('text', { x: cx + r, y: 184, 'text-anchor': 'middle' }, '100 Gier'));
  const past = [['Gestern', 1], ['Vor 1 Woche', 7], ['Vor 1 Monat', 30]].map(([t, n]) => [t, S.fng.get(dkey(Date.parse(d) - n * DAY))]).filter(p => p[1] !== undefined);
  root.replaceChildren(s, el('ul', {}, ...past.map(([t, p]) => el('li', {}, t, el('b', {}, el('i', { className: `z${zone(p)}` }), String(p)), ZONES[zone(p)][1]))));
}

// ---------- Funding im 4h-Raster ----------
let sel4 = null;
function funding4() {
  const root = $('#f4'), W = root.clientWidth, R = 54, n = 42, m = new Map();
  if (!W) return; // Tab gerade nicht sichtbar
  for (const rows of Object.values(data.funding4h || {})) for (const [b, v] of rows) m.set(b, [...(m.get(b) || []), v]);
  const cur = Math.floor(Date.now() / H4) * H4, rates = Object.values(S.now).map(x => x.rate);
  if (rates.length) m.set(cur, rates);
  const pts = Array.from({ length: n }, (_, i) => cur - (n - 1 - i) * H4).map((b, i) => [i, b, m.has(b) ? mean(m.get(b)) : null]);
  const vals = pts.filter(p => p[2] !== null).map(p => p[2]);
  if (!vals.length) { $('#f4out').textContent = ''; return root.replaceChildren(el('p', { className: 'empty', textContent: 'Noch keine 4-Stunden-Werte.' })); }
  let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals); const pad = (hi - lo || 1e-5) * .06;
  if (lo < 0) lo -= pad; if (hi > 0) hi += pad;
  const h = 170, top = 8, slot = (W - R) / n, w = Math.max(2, slot - 2), y = v => top + h - (v - lo) / (hi - lo || 1) * h;
  const s = svg('svg', { viewBox: `0 0 ${W} ${h + 32}`, height: h + 32, tabindex: 0, role: 'img', 'aria-label': 'Funding Rate der letzten 7 Tage in 4-Stunden-Schritten. Pfeiltasten wählen einen Zeitraum.' });
  for (const t of niceTicks(lo, hi)) s.append(svg('line', { x1: 0, x2: W - R, y1: y(t), y2: y(t), class: 'grid' }), svg('text', { x: W, y: y(t) + 4, 'text-anchor': 'end' }, nf(3).format(t * 100) + ' %'));
  const mark = svg('rect', { y: top, width: slot, height: h, class: 'mark' }); s.append(mark);
  let seen = '';
  for (const [i, b, v] of pts) {
    if (v !== null) s.append(svg('rect', { x: i * slot + (slot - w) / 2, width: w, y: Math.min(y(0), y(v)), height: Math.max(1, Math.abs(y(v) - y(0))), rx: Math.min(2, w / 3), class: v >= 0 ? 'pos' : 'neg' }));
    const k = new Date(b).toLocaleDateString('de-DE', { weekday: 'short' });
    if (seen && k !== seen && i < n - 3) s.append(svg('line', { x1: i * slot, x2: i * slot, y1: top + h, y2: top + h + 5, class: 'grid' }), svg('text', { x: i * slot + 3, y: h + 26 }, k));
    seen = k;
  }
  const show = i => {
    sel4 = i;
    const [, b, v] = pts[i ?? n - 1], hr = t => new Date(t).getHours();
    const day = new Date(b).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
    $('#f4out').replaceChildren(el('span', { textContent: `${day}, ${hr(b)}–${hr(b + H4)} Uhr${b === cur ? ' (läuft)' : ''}` }), el('b', { textContent: v === null ? 'kein Wert' : pct(v) }));
    mark.setAttribute('x', (i ?? 0) * slot); mark.setAttribute('visibility', i === null ? 'hidden' : 'visible');
  };
  const pick = e => show(Math.max(0, Math.min(n - 1, Math.floor((e.clientX - s.getBoundingClientRect().left) / slot))));
  s.addEventListener('pointerdown', pick); s.addEventListener('pointermove', pick);
  s.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') show(null); });
  s.addEventListener('keydown', e => {
    const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (k) { e.preventDefault(); show(Math.max(0, Math.min(n - 1, (sel4 ?? n - 1) + k))); }
    if (e.key === 'Escape') show(null);
  });
  root.replaceChildren(s); show(sel4);
}

// ---------- Diagramme: vier Felder, eine Zeitachse ----------
const PANELS = [
  { key: 'price', name: 'Bitcoin-Kurs', kind: 'line', h: 150, fmt: usd, tick: v => nf(0, { maximumFractionDigits: 1 }).format(v / 1000) + 'k' },
  { key: 'funding', name: 'Funding Rate, Tagesmittel je 8 h', kind: 'bar', h: 120, fmt: v => pct(v), tick: v => nf(3).format(v * 100) + ' %' },
  { key: 'etf', name: 'ETF-Zu- und Abflüsse', kind: 'bar', h: 130, fmt: mio, tick: v => nf(0).format(v / 1e6) + ' M' },
  { key: 'fng', name: 'Fear & Greed Index', kind: 'line', h: 120, fmt: v => String(v), tick: v => String(v), dom: [0, 100], ticks: [0, LIMITS.fearLow, LIMITS.fearHigh, 100], refs: [LIMITS.fearLow, LIMITS.fearHigh] },
];
function niceTicks(lo, hi, n = 4) {
  const raw = (hi - lo) / n || 1, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(m => m * p).find(s => s >= raw);
  const t = []; for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9; i++) t.push(i * step || 0);
  return t;
}
function charts() {
  const root = $('#charts'), W = root.clientWidth, R = 54, n = S.days.length, slot = (W - R) / n;
  if (!W) return;
  const x = i => slot * (i + .5);
  root.replaceChildren(...PANELS.map((p, pi) => {
    const m = S[p.key], pts = S.days.map((d, i) => [i, m.get(d)]).filter(q => q[1] !== undefined);
    const outp = el('output'), fig = el('figure', {}, el('figcaption', {}, el('span', { textContent: p.name }), outp));
    p.out = outp; p.cross = null;
    if (!pts.length) {
      const noKey = p.key === 'etf' && data.status.etf?.error === 'kein API-Key';
      fig.append(el('p', { className: 'empty', textContent: noKey
        ? 'Für ETF-Flows fehlt noch ein API-Key. Leg ihn in GitHub unter Settings → Secrets and variables → Actions als SOSOVALUE_API_KEY oder COINGLASS_API_KEY an und starte danach den Workflow „Daten aktualisieren“.'
        : 'Für diesen Zeitraum sind keine Daten vorhanden.' }));
      return fig;
    }
    const lastPanel = pi === PANELS.length - 1, top = 8, h = p.h, H2 = h + top + (lastPanel ? 24 : 6);
    const vals = pts.map(q => q[1]);
    let [lo, hi] = p.dom || [Math.min(...vals), Math.max(...vals)];
    if (!p.dom) {
      if (p.kind === 'bar') { lo = Math.min(0, lo); hi = Math.max(0, hi); }
      const pad = (hi - lo || Math.abs(hi) || 1) * .06; if (p.kind !== 'bar' || lo < 0) lo -= pad; if (p.kind !== 'bar' || hi > 0) hi += pad;
    }
    const y = v => top + h - (v - lo) / (hi - lo) * h;
    const s = svg('svg', { viewBox: `0 0 ${W} ${H2}`, height: H2, tabindex: 0, role: 'img', 'aria-label': `${p.name}, ${range} Tage. Zuletzt ${p.fmt(vals.at(-1))}. Pfeiltasten wählen einen Tag.` });
    if (p.key === 'fng') ZONES.forEach(([from], i) => { const to = ZONES[i + 1]?.[0] ?? 100; s.append(svg('rect', { x: 0, width: W - R, y: y(to), height: y(from) - y(to), class: `band z${i}` })); });
    for (const t of p.ticks || niceTicks(lo, hi)) {
      s.append(svg('line', { x1: 0, x2: W - R, y1: y(t), y2: y(t), class: p.refs?.includes(t) ? 'ref' : 'grid' }),
        svg('text', { x: W, y: y(t) + 4, 'text-anchor': 'end' }, p.tick(t)));
    }
    if (p.kind === 'line') {
      let d = ''; pts.forEach(([i, v], k) => { d += `${k ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; });
      const [li, lv] = pts.at(-1);
      s.append(svg('path', { d, class: 'l' }), svg('circle', { cx: x(li), cy: y(lv), r: 4.5, class: 'dot' }));
    } else {
      const w = Math.min(24, slot > 4 ? slot - 2 : slot * .75);
      for (const [i, v] of pts) s.append(svg('rect', { x: x(i) - w / 2, width: w, y: Math.min(y(0), y(v)), height: Math.max(1, Math.abs(y(v) - y(0))), rx: Math.min(2, w / 3), class: v >= 0 ? 'pos' : 'neg' }));
    }
    if (lastPanel) for (const f of [0, .5, 1]) {
      const i = Math.round(f * (n - 1));
      s.append(svg('text', { x: f === 0 ? 0 : f === 1 ? W - R : x(i), y: H2 - 4, 'text-anchor': ['start', 'middle', 'end'][f * 2] }, dfmt(S.days[i])));
    }
    p.cross = svg('line', { y1: top, y2: top + h, class: 'cross', visibility: 'hidden' });
    s.append(p.cross);
    const pick = e => { const b = s.getBoundingClientRect(); setCursor(Math.max(0, Math.min(n - 1, Math.floor((e.clientX - b.left) / slot)))); };
    s.addEventListener('pointerdown', pick);
    s.addEventListener('pointermove', pick);
    s.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') setCursor(null); });
    s.addEventListener('keydown', e => {
      const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (k) { e.preventDefault(); setCursor(Math.max(0, Math.min(n - 1, (cursor ?? n - 1) + k))); }
      if (e.key === 'Escape') setCursor(null);
    });
    fig.append(s); p.x = x;
    return fig;
  }));
  setCursor(cursor);
}
function setCursor(i) {
  cursor = i;
  $('#cursor').textContent = i === null ? 'Tag antippen' : dfmt(S.days[i], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  for (const p of PANELS) {
    const m = S[p.key];
    if (i === null) {
      const d = S.days.findLast(k => m.has(k));
      p.out.textContent = d ? p.fmt(m.get(d)) : '';
      p.cross?.setAttribute('visibility', 'hidden');
    } else {
      const v = m.get(S.days[i]);
      p.out.textContent = v === undefined ? 'kein Wert' : p.fmt(v);
      if (p.cross) { p.cross.setAttribute('x1', p.x(i)); p.cross.setAttribute('x2', p.x(i)); p.cross.setAttribute('visibility', 'visible'); }
    }
  }
}

// ---------- Tabellen ----------
const row = cells => el('tr', {}, ...cells.map(c => el('td', { textContent: c })));
function tables() {
  $('#exchanges tbody').replaceChildren(...Object.keys(NAMES).map(k => {
    const f = S.now[k];
    if (!f) return row([NAMES[k], '–', '–', 'fehlt']);
    return row([NAMES[k], pct(f.rate), pct(f.rate * 3 * 365, 1), f.live ? (f.via ? 'live*' : 'live') : new Date(f.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })]);
  }));
  $('#table tbody').replaceChildren(...[...S.days].reverse().map(d => {
    const g = (m, f) => m.has(d) ? f(m.get(d)) : '–';
    return row([dfmt(d, { day: '2-digit', month: '2-digit', year: '2-digit' }), g(S.price, v => nf(0).format(v)), g(S.funding, v => pct(v)), g(S.etf, v => nf(0, sign).format(v / 1e6)), g(S.fng, String)]);
  }));
}
$('#csv').onclick = () => {
  const lines = ['datum;btc_usd;funding_8h;etf_netto_usd;fear_greed', ...S.days.map(d => [d, ...['price', 'funding', 'etf', 'fng'].map(k => String(S[k].get(d) ?? '').replace('.', ','))].join(';'))];
  const a = el('a', { href: URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })), download: 'btc-radar.csv' });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

function header() {
  const p = [...S.price].sort(), cur = p.at(-1), prev = p.at(-2);
  $('#price').textContent = cur ? usd(cur[1]) : '–';
  $('#priceChg').textContent = cur && prev ? `${pct(cur[1] / prev[1] - 1, 2)} seit Tagesbeginn (UTC)` : '';
  const mk = [live.market, data.market].find(m => m && Date.now() - m.at < DAY), cap = mk && cur ? mk.supply * cur[1] : null;
  const tile = (t, v, n) => el('div', {}, el('dt', { textContent: t }), el('dd', { textContent: v }), el('dd', { textContent: n }));
  $('#market').replaceChildren(
    tile('Handelsvolumen 24 h', mk ? big(mk.volume) : '–', cap ? `${nf(1).format(mk.volume / cap * 100)} % der Marktkap.` : 'keine aktuellen Daten'),
    tile('Marktkapitalisierung', cap ? big(cap) : '–', cap ? `${nf(2).format(mk.supply / 1e6)} Mio. BTC im Umlauf` : 'keine aktuellen Daten'));
  const at = Date.parse(data.updated), st = $('#stand'), old = !at || Date.now() - at > 12 * H;
  st.classList.toggle('warn', old);
  st.textContent = !at ? 'Noch keine Daten abgerufen' : `${old ? 'Veraltet, Stand' : 'Stand'} ${new Date(at).toLocaleString('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
  const link = (t, u) => el('a', { textContent: t, href: u, rel: 'noopener' });
  $('#sources').replaceChildren('Fear & Greed Index: ', link('Alternative.me', 'https://alternative.me/crypto/fear-and-greed-index/'), '. Kurs: Kraken. Funding: öffentliche Schnittstellen der Börsen.', mk ? ` Spot-Volumen und Umlaufmenge: ${mk.src}.` : '', ' Kerzen: Kraken. Open Interest, Long/Short-Verhältnis und Kaufdruck: OKX. Orderbücher: Coinbase, Bitstamp. Termine: Fed, BLS, BEA, EZB, Eurostat. Prognosen: Forex Factory.', data.etf.provider ? ` ETF-Flows: ${data.etf.provider}.` : '');
}
function render() {
  if (!data) return;
  S = prepare(); header(); ampel(); levels(); calendar(); readings(); gauge(); funding4(); charts(); tables();
  document.querySelectorAll('.seg button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.days === range));
}
document.querySelectorAll('.seg button').forEach(b => b.onclick = () => {
  range = +b.dataset.days; cursor = null;
  try { localStorage.range = range; } catch {}
  render();
});
// ---------- Tabs ----------
const tabs = [...document.querySelectorAll('[role=tab]')];
function openTab(id, focus) {
  const t = tabs.find(x => x.id === `t-${id}`) || tabs[0];
  for (const x of tabs) {
    const on = x === t;
    x.setAttribute('aria-selected', on); x.tabIndex = on ? 0 : -1;
    document.getElementById(x.getAttribute('aria-controls')).hidden = !on;
  }
  if (focus) t.focus();
  try { localStorage.tab = t.id.slice(2); } catch {}
  scrollTo(0, 0);
  if (data) { funding4(); charts(); } // brauchen die sichtbare Breite
}
tabs.forEach((t, i) => {
  t.onclick = () => openTab(t.id.slice(2));
  t.onkeydown = e => {
    const k = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (k !== undefined) { e.preventDefault(); openTab(tabs[(k + tabs.length) % tabs.length].id.slice(2), true); }
  };
});
try { if (localStorage.tab) openTab(localStorage.tab); } catch {}

let width = 0;
new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (w !== width) { width = w; if (data) { funding4(); charts(); } } }).observe($('#charts'));

async function load() {
  try { data = await j('data/market.json'); }
  catch { if (!data) { $('#stand').textContent = 'Daten konnten nicht geladen werden'; $('#stand').classList.add('warn'); return; } }
  back ??= await j('data/backtest.json').catch(() => null);
  cal ??= await j('data/calendar.json').catch(() => null);
  render();
  // nacheinander, damit Kraken und OKX nicht wegen zu vieler Abrufe ablehnen
  refreshSignals().then(() => new Promise(z => setTimeout(z, 1500))).then(refreshLevels); await refreshLive();
}
load();
setInterval(() => { if (!document.hidden) load(); }, 5 * 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
