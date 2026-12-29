// Reine Umrechnungsfunktionen (ohne Netzwerk), damit sie testbar bleiben.
// Alle Funding-Raten werden auf einen 8-Stunden-Zeitraum normiert.
export const H = 3600e3;
export const day = ms => new Date(Number(ms)).toISOString().slice(0, 10);

export function num(x) {
  if (x === null || x === undefined || x === '') return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}

// rows: [ms, Rate, IntervallStunden] -> [[Datum, Tagesmittel als 8h-Rate]]
export function dailyFunding(rows) {
  const m = new Map();
  for (const [t, r, h] of rows) {
    const v = num(r);
    if (v === null || !h) continue;
    const k = day(t), e = m.get(k) || [0, 0];
    e[0] += v * 8 / h; e[1]++;
    m.set(k, e);
  }
  return [...m].map(([d, [s, n]]) => [d, +(s / n).toPrecision(6)]).sort(byDate);
}

// Dieselben rows im 4h-Raster (UTC): eine Zahlung zum Zeitpunkt t gilt fuer die
// h Stunden davor, eine 8h-Rate fuellt also zwei Felder. `current` ist die
// laufende, noch nicht gezahlte Rate und fuellt die Felder seit der letzten Zahlung.
export function fourHourly(rows, current, now, days = 30) {
  const S = 4 * H, m = new Map();
  for (const [t0, r, h] of rows) {
    const v = num(r), t = Math.round(t0 / H) * H;
    if (v === null || !h) continue;
    for (let b = Math.floor((t - h * H) / S) * S; b < t; b += S) {
      const e = m.get(b) || [0, 0];
      e[0] += v * 8 / h; e[1]++;
      m.set(b, e);
    }
  }
  const out = [...m].map(([b, [s, n]]) => [b, +(s / n).toPrecision(5)]).sort((a, b) => a[0] - b[0]);
  if (out.length && num(current) !== null) for (let b = out.at(-1)[0] + S; b <= now; b += S) out.push([b, +num(current).toPrecision(5)]);
  return out.filter(x => x[0] > now - days * 24 * H);
}

// Hyperliquid liefert die laufenden Raten von Binance und Bybit mit.
export function venueRates(j) {
  const v = new Map((Array.isArray(j) ? j : []).find(x => x[0] === 'BTC')?.[1] || []), out = {};
  for (const [k, name] of [['binance', 'BinPerp'], ['bybit', 'BybitPerp']]) {
    const d = v.get(name), r = num(d?.fundingRate);
    if (r !== null) out[k] = r * 8 / (Number(d.fundingIntervalHours) || 8);
  }
  return out;
}

// OKX/Bitget koennen den Zahlungsabstand aendern: aus den Zeitstempeln ableiten.
export function withIntervals(rows) {
  const s = [...rows].sort((a, b) => a[0] - b[0]);
  return s.map(([t, r], i) => {
    const gap = i ? (t - s[i - 1][0]) / H : s[1] ? (s[1][0] - t) / H : 8;
    return [t, r, Math.min(8, Math.max(1, Math.round(gap)))];
  });
}

const byDate = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

// Neue Tage ueberschreiben alte. Der frueheste neue Tag ist evtl. nur teilweise
// geladen; ein schon gespeicherter Wert bleibt dort deshalb stehen.
export function merge(oldRows = [], newRows = [], { keepFirst = false, max = 800 } = {}) {
  const m = new Map(oldRows);
  newRows.forEach(([d, v], i) => { if (!(keepFirst && i === 0 && m.has(d))) m.set(d, v); });
  return [...m].sort(byDate).slice(-max);
}

export function parseCoinglass(j) {
  if (String(j?.code) !== '0' || !Array.isArray(j.data)) throw new Error(`CoinGlass: ${j?.msg || 'unerwartete Antwort'}`);
  return cleanFlows(j.data.map(r => [day(r.timestamp), num(r.flow_usd)]));
}

export function parseSoso(j) {
  const a = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : j?.data?.list;
  if (!Array.isArray(a)) throw new Error(`SoSoValue: ${j?.message || j?.msg || 'unerwartete Antwort'}`);
  return cleanFlows(a.map(r => [String(r.date).slice(0, 10), num(r.total_net_inflow)]));
}

// Fehlende Werte sind keine Null. Steht am juengsten Tag exakt 0, haben die
// Fonds in der Regel noch nicht gemeldet; der Tag kommt beim naechsten Lauf.
function cleanFlows(rows) {
  const r = rows.filter(x => x[1] !== null && /^\d{4}-\d\d-\d\d$/.test(x[0])).sort(byDate);
  if (r.length && r.at(-1)[1] === 0) r.pop();
  return r;
}
