// Laeuft in GitHub Actions: holt alle Quellen und schreibt data/market.json.
// Faellt eine Quelle aus, bleiben ihre zuletzt gespeicherten Werte erhalten.
import { readFile, writeFile } from 'node:fs/promises';
import { H, day, num, dailyFunding, fourHourly, venueRates, withIntervals, merge, parseCoinglass, parseSoso } from './lib.mjs';
import { FRAMES, latest, fromKraken, derivs, DERIV_URLS } from '../signals.js';
import { loadLiq, loadWalls } from '../levels.js';
import { slimFF } from '../calendar.js';

const FILE = new URL('../data/market.json', import.meta.url);
const now = Date.now(), DAYS = 90;
const old = await readFile(FILE, 'utf8').then(JSON.parse, e => {
  if (e.code === 'ENOENT') return {};
  throw e; // kaputte Datei nicht still ueberschreiben
});
const out = {
  updated: new Date(now).toISOString(),
  price: old.price || [], fng: old.fng || [],
  funding: { ...old.funding }, fundingNow: { ...old.fundingNow }, funding4h: { ...old.funding4h },
  etf: old.etf || { provider: null, days: [] }, status: { ...old.status }, market: old.market || null, signals: { ...old.signals }, der: old.der || null, ff: old.ff || [], liq: old.liq || null, walls: old.walls || null,
};

async function get(url, opt = {}) {
  const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
const post = (url, body) => get(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

let good = 0;
async function source(name, fn) {
  try {
    await fn(); good++;
    out.status[name] = { ok: true, at: out.updated };
    console.log(`ok      ${name}`);
  } catch (e) {
    out.status[name] = { ok: false, at: old.status?.[name]?.at || null, error: String(e.message).slice(0, 160) };
    console.log(`FEHLER  ${name}: ${e.message}`);
  }
}
function setFunding(ex, rows, current, rows4h = rows) {
  const d = dailyFunding(rows);
  if (!d.length) throw new Error('keine Funding-Daten');
  out.funding[ex] = merge(out.funding[ex], d, { keepFirst: true });
  out.funding4h[ex] = fourHourly(rows4h, current, now);
  if (num(current) !== null) out.fundingNow[ex] = { rate: num(current), at: now };
}

await source('price', async () => {
  const j = await get('https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=1440');
  if (j.error?.length) throw new Error(j.error[0]);
  const rows = Object.entries(j.result).find(([k]) => k !== 'last')[1];
  out.price = merge(out.price, rows.map(r => [day(r[0] * 1000), num(r[4])]));
});

await source('kalender', async () => {
  const f = await get('https://nfs.faireconomy.media/ff_calendar_thisweek.json', { headers: { 'user-agent': 'btc-radar' } });
  if (!Array.isArray(f)) throw new Error('unerwartete Antwort');
  out.ff = slimFF(f);
});

await source('ampel', async () => {
  for (const f of FRAMES) {
    await new Promise(r => setTimeout(r, 1200)); // Kraken begrenzt die Abruffrequenz
    const j = await get(`https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=${f.min}`);
    if (j.error?.length) throw new Error(j.error[0]);
    out.signals[f.id] = latest(fromKraken(Object.entries(j.result).find(([k]) => k !== 'last')[1], f.min, Date.now()), f.min);
  }
});

await source('derivate', async () => { out.der = { ...derivs(...await Promise.all(DERIV_URLS.map(u => get(u)))), at: now }; });

await source('liquidationen', async () => { out.liq = await loadLiq(get); });
await source('orders', async () => {
  const price = out.liq?.price || out.price.at(-1)?.[1];
  const w = await loadWalls(u => get(u, { headers: { 'user-agent': 'btc-radar' } }), price, console.log);
  if (w.fails.length) console.log(`        ${w.fails.join(', ')}`);
  out.walls = w;
});

// Spot-Volumen (24 h) und Umlaufmenge; die Marktkapitalisierung rechnet die App
// als Umlaufmenge x Kurs, damit sie zum angezeigten Kurs passt.
await source('market', async () => {
  let m;
  try {
    const d = (await get('https://api.alternative.me/v2/ticker/bitcoin/')).data['1'];
    m = { volume: num(d.quotes.USD.volume_24h), supply: num(d.circulating_supply), src: 'Alternative.me' };
  } catch {
    const d = (await get('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd&include_market_cap=true&include_24hr_vol=true')).bitcoin;
    m = { volume: num(d.usd_24h_vol), supply: d.usd_market_cap / d.usd, src: 'CoinGecko' };
  }
  if (!(m.volume > 0 && m.supply > 0)) throw new Error('unplausible Marktdaten');
  out.market = { ...m, at: now };
});

await source('fng', async () => {
  const j = await get('https://api.alternative.me/fng/?limit=800');
  if (!j.data?.length) throw new Error('leere Antwort');
  out.fng = merge(out.fng, j.data.map(r => [day(r.timestamp * 1000), num(r.value)]).reverse());
});

await source('okx', async () => {
  const b = 'https://www.okx.com/api/v5/public/';
  const rows = []; let after = '';
  for (let i = 0; i < 4; i++) {
    const j = await get(`${b}funding-rate-history?instId=BTC-USDT-SWAP&limit=100${after}`);
    if (j.code !== '0') throw new Error(j.msg);
    if (!j.data.length) break;
    rows.push(...j.data.map(r => [Number(r.fundingTime), r.realizedRate || r.fundingRate]));
    after = `&after=${j.data.at(-1).fundingTime}`;
  }
  const c = (await get(`${b}funding-rate?instId=BTC-USDT-SWAP`)).data[0];
  setFunding('okx', withIntervals(rows), c.fundingRate * 8 / ((c.nextFundingTime - c.fundingTime) / H || 8));
});

await source('bitget', async () => {
  const b = 'https://api.bitget.com/api/v2/mix/market/', q = 'symbol=BTCUSDT&productType=usdt-futures';
  const rows = [];
  for (let p = 1; p <= 3; p++) {
    const j = await get(`${b}history-fund-rate?${q}&pageSize=100&pageNo=${p}`);
    if (j.code !== '00000') throw new Error(j.msg);
    rows.push(...j.data.map(r => [Number(r.fundingTime), r.fundingRate]));
    if (j.data.length < 100) break;
  }
  const c = (await get(`${b}current-fund-rate?${q}`)).data[0];
  setFunding('bitget', withIntervals(rows), c.fundingRate * 8 / (Number(c.fundingRateInterval) || 8));
});

await source('deribit', async () => {
  const b = 'https://www.deribit.com/api/v2/public/', rows = [], hourly = [];
  for (let end = now; end > now - DAYS * 24 * H; end -= 30 * 24 * H) {
    const j = await get(`${b}get_funding_rate_history?instrument_name=BTC-PERPETUAL&start_timestamp=${end - 30 * 24 * H}&end_timestamp=${end}`);
    rows.push(...j.result.map(r => [r.timestamp, r.interest_8h, 8]));
    hourly.push(...j.result.map(r => [r.timestamp, r.interest_1h, 1]));
  }
  const c = (await get(`${b}ticker?instrument_name=BTC-PERPETUAL`)).result;
  setFunding('deribit', rows, c.funding_8h, hourly);
});

await source('hyperliquid', async () => {
  const u = 'https://api.hyperliquid.xyz/info', rows = [];
  let start = now - DAYS * 24 * H;
  for (let i = 0; i < 8; i++) {
    const j = await post(u, { type: 'fundingHistory', coin: 'BTC', startTime: start });
    if (!j.length) break;
    rows.push(...j.map(r => [r.time, r.fundingRate, 1]));
    start = j.at(-1).time + 1;
    if (now - start < H) break;
  }
  const [meta, ctx] = await post(u, { type: 'metaAndAssetCtxs' });
  setFunding('hyperliquid', rows, ctx[meta.universe.findIndex(a => a.name === 'BTC')].funding * 8);
});

// Fuer Binance und Bybit gibt es so nur den laufenden Wert. Der 4h-Verlauf
// waechst deshalb ab jetzt mit jedem Lauf um ein Feld.
await source('binanceBybit', async () => {
  const r = venueRates(await post('https://api.hyperliquid.xyz/info', { type: 'predictedFundings' }));
  if (!Object.keys(r).length) throw new Error('keine Raten fuer Binance/Bybit');
  const b = Math.floor(now / (4 * H)) * 4 * H;
  for (const k in r) {
    out.fundingNow[k] = { rate: r[k], at: now };
    out.funding4h[k] = [...(out.funding4h[k] || []).filter(x => x[0] !== b && x[0] > now - 30 * 24 * H), [b, r[k]]];
    console.log(`        ${k}: ${r[k]}`);
  }
});

const { COINGLASS_API_KEY: CG, SOSOVALUE_API_KEY: SO } = process.env;
if (CG || SO) {
  await source('etf', async () => {
    const days = CG
      ? parseCoinglass(await get('https://open-api-v4.coinglass.com/api/etf/bitcoin/flow-history', { headers: { 'CG-API-KEY': CG } }))
      : parseSoso(await get('https://openapi.sosovalue.com/openapi/v1/etfs/summary-history?symbol=BTC&country_code=US&limit=300', { headers: { 'x-soso-api-key': SO } }));
    if (!days.length) throw new Error('keine ETF-Daten');
    out.etf = { provider: CG ? 'CoinGlass' : 'SoSoValue', days: merge(out.etf.days, days) };
  });
} else {
  out.status.etf = { ok: false, at: old.status?.etf?.at || null, error: 'kein API-Key' };
  console.log('--      etf: kein API-Key hinterlegt, uebersprungen');
}

if (!good) { console.error('Keine einzige Quelle erreichbar, Datei bleibt unveraendert.'); process.exit(1); }
await writeFile(FILE, JSON.stringify(out));
