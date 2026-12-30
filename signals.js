// Regeln der Handelsampel. Wird von der App und vom Rueckblick-Test gemeinsam
// benutzt, damit der Test genau das prueft, was die App anzeigt.
export const FRAMES = [
  { id: '15m', min: 15, name: '15 Minuten', use: 'sehr kurzfristig' },
  { id: '1h', min: 60, name: '1 Stunde', use: 'innerhalb eines Tages' },
  { id: '4h', min: 240, name: '4 Stunden', use: 'mehrere Tage' },
  { id: '1d', min: 1440, name: '1 Tag', use: 'Wochen bis Monate' },
];
export const RULES = {
  need: 5,            // so viele der 9 Signale muessen netto in eine Richtung zeigen
  adx: 20,            // darunter gilt der Markt als trendlos
  rsiUp: 55, rsiDown: 45, rsiHot: 75, rsiCold: 25,
  breakout: 20,       // Kerzen fuer Hoch/Tief
  stopAtr: 2,
  fundingHigh: 0.0003, fundingLow: -0.0001,
  etf5: 500e6,        // Summe 5 Handelstage
  fear: 25, greed: 75,
  oi: 0.02, oiPrice: 0.01,  // Open Interest +2 % und Kurs +/-1 % in 24 h
  crowd: 1.5,               // Long/Short-Verhaeltnis: Standardabweichungen vom 30-Tage-Mittel
  taker: 0.01,              // Kaufanteil 51 % bzw. 49 %
  brake: 3,                 // so viele Umfeld-Werte muessen netto dagegen sprechen
};
export const VOTES = ['Kurs zum 50er-Schnitt', '20er- zum 50er-Schnitt', 'MACD', 'RSI', `Ausbruch aus ${RULES.breakout} Kerzen`, 'Kurs zum 200er-Schnitt', 'Trendstärke (ADX)', 'Volumenfluss (OBV)', 'Bollinger-Bänder'];

function ema(a, n) {
  const k = 2 / (n + 1), out = []; let e = a[0];
  for (const x of a) { e += k * (x - e); out.push(e); }
  return out;
}
function wilder(a, n) {
  const out = []; let s = 0;
  a.forEach((x, i) => { s = i < n ? s + (x - s) / (i + 1) : s + (x - s) / n; out.push(s); });
  return out;
}
const sgn = (x, up = 0, down = 0) => (x > up ? 1 : x < down ? -1 : 0);

// rows: abgeschlossene Kerzen [Startzeit ms, open, high, low, close, volumen], alt -> neu
// use/need nur fuer den Vergleich mit den frueheren fuenf Signalen
export function series(rows, { use = VOTES.length, need = RULES.need } = {}) {
  const c = rows.map(r => r[4]), e20 = ema(c, 20), e50 = ema(c, 50), e12 = ema(c, 12), e26 = ema(c, 26);
  const macd = e12.map((x, i) => x - e26[i]), sig = ema(macd, 9);
  const d = c.map((x, i) => (i ? x - c[i - 1] : 0));
  const up = wilder(d.map(x => Math.max(x, 0)), 14), dn = wilder(d.map(x => Math.max(-x, 0)), 14);
  const atr = wilder(rows.map((r, i) => (i ? Math.max(r[2], c[i - 1]) - Math.min(r[3], c[i - 1]) : r[2] - r[3])), 14);
  const e200 = ema(c, 200);
  let v = 0; const obv = d.map((x, i) => (v += Math.sign(x) * (rows[i][5] || 0))), obvE = ema(obv, 20);
  const dmU = rows.map((r, i) => { if (!i) return 0; const a = r[2] - rows[i - 1][2], b = rows[i - 1][3] - r[3]; return a > b && a > 0 ? a : 0; });
  const dmD = rows.map((r, i) => { if (!i) return 0; const a = r[2] - rows[i - 1][2], b = rows[i - 1][3] - r[3]; return b > a && b > 0 ? b : 0; });
  const diU = wilder(dmU, 14), diD = wilder(dmD, 14);
  const adx = wilder(diU.map((x, i) => (x + diD[i] ? 100 * Math.abs(x - diD[i]) / (x + diD[i]) : 0)), 14);
  let state = 0;
  return rows.map((r, i) => {
    const rsi = up[i] + dn[i] ? 100 * up[i] / (up[i] + dn[i]) : 50;
    let hi = -Infinity, lo = Infinity;
    for (let k = Math.max(0, i - RULES.breakout); k < i; k++) { hi = Math.max(hi, rows[k][2]); lo = Math.min(lo, rows[k][3]); }
    const votes = [sgn(c[i] - e50[i]), sgn(e20[i] - e50[i]), sgn(macd[i] - sig[i]), sgn(rsi, RULES.rsiUp, RULES.rsiDown), sgn(c[i], hi, lo)];
    const w = c.slice(Math.max(0, i - 19), i + 1), mid = w.reduce((a, b) => a + b, 0) / w.length, sd = Math.sqrt(w.reduce((a, b) => a + (b - mid) ** 2, 0) / w.length);
    votes.push(sgn(c[i] - e200[i]), adx[i] >= RULES.adx ? sgn(diU[i] - diD[i]) : 0, sgn(obv[i] - obvE[i]), sgn(c[i], mid + 2 * sd, mid - 2 * sd));
    votes.length = use;
    const sum = votes.reduce((a, b) => a + b, 0);
    // Ein Signal bleibt, bis die Mehrheit weg ist (Summe 0 oder dagegen). Sonst
    // wechselt es bei jeder kleinen Bewegung und die Kosten fressen es auf.
    if (sum >= need) state = 1; else if (sum <= -need) state = -1; else if (sum * state <= 0) state = 0;
    return { votes, sum, light: state, rsi, adx: adx[i], atr: atr[i], close: c[i] };
  });
}
// Letzter abgeschlossener Stand; `at` ist der Zeitpunkt des Kerzenschlusses
export function latest(rows, min) {
  if (rows.length < 250) throw new Error('zu wenige Kerzen');
  return { ...series(rows).at(-1), at: rows.at(-1)[0] + min * 60e3, chg24: rows.at(-1)[4] / rows.at(-1 - 1440 / min)[4] - 1 };
}
// Kraken: letzte Zeile ist die laufende Kerze und zaehlt nicht mit
export const fromKraken = (list, min, now) => list.map(r => [r[0] * 1000, +r[1], +r[2], +r[3], +r[4], +r[6]]).filter(r => r[0] + min * 60e3 <= now);

// OKX-Statistik in Stundenwerten, neu -> alt; die erste Zeile laeuft noch
export function derivs(oi, ls, tk) {
  for (const x of [oi, ls, tk]) if (x?.code !== '0' || !(x.data?.length > 25)) throw new Error(`OKX: ${x?.msg || 'zu wenige Daten'}`);
  const r = ls.data.map(x => +x[1]), m = r.reduce((a, b) => a + b, 0) / r.length, sd = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length);
  let sell = 0, buy = 0; for (const x of tk.data.slice(1, 25)) { sell += +x[1]; buy += +x[2]; }
  return { oi: +oi.data[0][1], oiChg: oi.data[0][1] / oi.data[24][1] - 1, ls: r[0], lsMean: m, lsZ: sd ? (r[0] - m) / sd : 0, buy: buy / (buy + sell) };
}
export const DERIV_URLS = ['contracts/open-interest-volume?ccy=BTC', 'contracts/long-short-account-ratio?ccy=BTC', 'taker-volume?ccy=BTC&instType=CONTRACTS'].map(x => `https://www.okx.com/api/v5/rubik/stat/${x}&period=1H`);

export function context({ funding, etf5, fng, der, chg24 }) {
  // Open Interest kommt in Dollar: Kursaenderung herausrechnen
  const oi = der && chg24 != null ? (1 + der.oiChg) / (1 + chg24) - 1 : null;
  return [
    funding == null ? null : { name: 'Funding', dir: funding >= RULES.fundingHigh ? -1 : funding <= RULES.fundingLow ? 1 : 0 },
    etf5 == null ? null : { name: 'ETF-Flows', dir: etf5 >= RULES.etf5 ? 1 : etf5 <= -RULES.etf5 ? -1 : 0 },
    fng == null ? null : { name: 'Fear & Greed', dir: fng < RULES.fear ? 1 : fng > RULES.greed ? -1 : 0 },
    oi == null ? null : { name: 'Open Interest', val: oi, dir: oi >= RULES.oi ? sgn(chg24, RULES.oiPrice, -RULES.oiPrice) : 0 },
    !der ? null : { name: 'Long/Short-Verhältnis', val: der.ls, dir: -sgn(der.lsZ, RULES.crowd, -RULES.crowd) },
    !der ? null : { name: 'Kaufdruck', val: der.buy, dir: sgn(der.buy - .5, RULES.taker, -RULES.taker) },
  ].filter(Boolean);
}
// Das Umfeld gibt nie selbst ein Signal, es kann eines nur auf Gelb bremsen.
export const braked = (light, ctx) => light !== 0 && ctx.reduce((s, c) => s + c.dir, 0) * light <= -RULES.brake;

export function backtest(rows, cost = 0.0006, opt = {}, warmup = 250) {
  const s = series(rows, opt); let pos = 0, eq = 1, peak = 1, dd = 0, trades = 0, wins = 0, open = 1, active = 0, long = 1, short = 1, top = 0, hdd = 0;
  const close = () => { if (pos) { trades++; if (eq > open) wins++; } };
  for (let i = warmup; i < rows.length - 1; i++) {
    const p = s[i].light;
    if (p !== pos) { if (pos) eq *= 1 - cost; close(); open = eq; if (p) eq *= 1 - cost; pos = p; }
    const f = Math.max(0, 1 + pos * (rows[i + 1][4] / rows[i][4] - 1));
    eq *= f; if (pos > 0) long *= f; if (pos < 0) short *= f;
    top = Math.max(top, rows[i][4]); hdd = Math.min(hdd, rows[i + 1][4] / top - 1);
    if (pos) active++;
    peak = Math.max(peak, eq); dd = Math.min(dd, eq / peak - 1);
  }
  close();
  return { from: rows[warmup][0], to: rows.at(-1)[0], ret: eq - 1, hold: rows.at(-1)[4] / rows[warmup][4] - 1, maxdd: dd, holddd: hdd, long: long - 1, short: short - 1, trades, wins, active: active / (rows.length - 1 - warmup) };
}
