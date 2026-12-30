// Regeln der Handelsampel. Wird von der App und vom Rueckblick-Test gemeinsam
// benutzt, damit der Test genau das prueft, was die App anzeigt.
export const FRAMES = [
  { id: '15m', min: 15, name: '15 Minuten', use: 'sehr kurzfristig' },
  { id: '1h', min: 60, name: '1 Stunde', use: 'innerhalb eines Tages' },
  { id: '4h', min: 240, name: '4 Stunden', use: 'mehrere Tage' },
  { id: '1d', min: 1440, name: '1 Tag', use: 'Wochen bis Monate' },
];
export const RULES = {
  need: 3,            // so viele der 5 Signale muessen netto in eine Richtung zeigen
  rsiUp: 55, rsiDown: 45, rsiHot: 75, rsiCold: 25,
  breakout: 20,       // Kerzen fuer Hoch/Tief
  stopAtr: 2,
  fundingHigh: 0.0003, fundingLow: -0.0001,
  etf5: 500e6,        // Summe 5 Handelstage
  fear: 25, greed: 75,
};
export const VOTES = ['Kurs zum 50er-Schnitt', '20er- zum 50er-Schnitt', 'MACD', 'RSI', `Ausbruch aus ${RULES.breakout} Kerzen`];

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

// rows: abgeschlossene Kerzen [Startzeit ms, open, high, low, close], alt -> neu
export function series(rows) {
  const c = rows.map(r => r[4]), e20 = ema(c, 20), e50 = ema(c, 50), e12 = ema(c, 12), e26 = ema(c, 26);
  const macd = e12.map((x, i) => x - e26[i]), sig = ema(macd, 9);
  const d = c.map((x, i) => (i ? x - c[i - 1] : 0));
  const up = wilder(d.map(x => Math.max(x, 0)), 14), dn = wilder(d.map(x => Math.max(-x, 0)), 14);
  const atr = wilder(rows.map((r, i) => (i ? Math.max(r[2], c[i - 1]) - Math.min(r[3], c[i - 1]) : r[2] - r[3])), 14);
  let state = 0;
  return rows.map((r, i) => {
    const rsi = up[i] + dn[i] ? 100 * up[i] / (up[i] + dn[i]) : 50;
    let hi = -Infinity, lo = Infinity;
    for (let k = Math.max(0, i - RULES.breakout); k < i; k++) { hi = Math.max(hi, rows[k][2]); lo = Math.min(lo, rows[k][3]); }
    const votes = [sgn(c[i] - e50[i]), sgn(e20[i] - e50[i]), sgn(macd[i] - sig[i]), sgn(rsi, RULES.rsiUp, RULES.rsiDown), sgn(c[i], hi, lo)];
    const sum = votes.reduce((a, b) => a + b, 0);
    // Ein Signal bleibt, bis die Mehrheit weg ist (Summe 0 oder dagegen). Sonst
    // wechselt es bei jeder kleinen Bewegung und die Kosten fressen es auf.
    if (sum >= RULES.need) state = 1; else if (sum <= -RULES.need) state = -1; else if (sum * state <= 0) state = 0;
    return { votes, sum, light: state, rsi, atr: atr[i], close: c[i] };
  });
}
// Letzter abgeschlossener Stand; `at` ist der Zeitpunkt des Kerzenschlusses
export function latest(rows, min) {
  if (rows.length < 100) throw new Error('zu wenige Kerzen');
  return { ...series(rows).at(-1), at: rows.at(-1)[0] + min * 60e3 };
}
// Kraken: letzte Zeile ist die laufende Kerze und zaehlt nicht mit
export const fromKraken = (list, min, now) => list.map(r => [r[0] * 1000, +r[1], +r[2], +r[3], +r[4]]).filter(r => r[0] + min * 60e3 <= now);

export function context({ funding, etf5, fng }) {
  return [
    funding == null ? null : { name: 'Funding', dir: funding >= RULES.fundingHigh ? -1 : funding <= RULES.fundingLow ? 1 : 0 },
    etf5 == null ? null : { name: 'ETF-Flows', dir: etf5 >= RULES.etf5 ? 1 : etf5 <= -RULES.etf5 ? -1 : 0 },
    fng == null ? null : { name: 'Fear & Greed', dir: fng < RULES.fear ? 1 : fng > RULES.greed ? -1 : 0 },
  ].filter(Boolean);
}
// Das Umfeld gibt nie selbst ein Signal, es kann eines nur auf Gelb bremsen.
export const braked = (light, ctx) => light !== 0 && ctx.reduce((s, c) => s + c.dir, 0) * light <= -2;

export function backtest(rows, cost = 0.0006, warmup = 100) {
  const s = series(rows); let pos = 0, eq = 1, peak = 1, dd = 0, trades = 0, wins = 0, open = 1, active = 0, long = 1, short = 1, top = 0, hdd = 0;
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
