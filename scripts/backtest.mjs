// Prueft die Ampelregeln an alten Kursen (Bitstamp BTC/USD) und schreibt
// data/backtest.json. Rechnet nur neu, wenn die Regeln sich geaendert haben
// oder das Ergebnis aelter als 7 Tage ist.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { FRAMES, backtest } from '../signals.js';
const FILE = new URL('../data/backtest.json', import.meta.url);
const rules = createHash('sha256').update(await readFile(new URL('../signals.js', import.meta.url))).digest('hex').slice(0, 12);
const old = await readFile(FILE, 'utf8').then(JSON.parse, () => null);
if (old?.rules === rules && Date.now() - old.at < 7 * 864e5) { console.log('Rueckblick aktuell'); process.exit(0); }
const YEARS = { '15m': 1, '1h': 3, '4h': 5, '1d': 8 };
const out = { at: Date.now(), rules, cost: 0.0006, frames: {} };
for (const f of FRAMES) {
  const step = f.min * 60, now = Math.floor(Date.now() / 1000), m = new Map();
  for (let start = Math.floor((now - YEARS[f.id] * 365.25 * 86400) / step) * step; start < now; start += 1000 * step) {
    const r = await fetch(`https://www.bitstamp.net/api/v2/ohlc/btcusd/?step=${step}&limit=1000&start=${start}`, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`Bitstamp HTTP ${r.status}`);
    for (const k of (await r.json()).data.ohlc) m.set(+k.timestamp, [k.timestamp * 1000, +k.open, +k.high, +k.low, +k.close, +k.volume]);
    await new Promise(z => setTimeout(z, 150));
  }
  const rows = [...m.values()].sort((a, b) => a[0] - b[0]).filter(r => r[4] > 0 && r[0] / 1000 + step <= now);
  const gaps = rows.filter((r, i) => i && r[0] - rows[i - 1][0] !== step * 1000).length;
  const full = backtest(rows), half = Math.floor(rows.length / 2);
  out.frames[f.id] = { ...full, candles: rows.length, gaps, h1: backtest(rows.slice(0, half)).ret, h2: backtest(rows.slice(half)).ret, hold2: backtest(rows.slice(half)).hold, gross: backtest(rows, 0).ret, old5: backtest(rows, 0.0006, { use: 5, need: 3 }).ret, old5h2: backtest(rows.slice(half), 0.0006, { use: 5, need: 3 }).ret };
  console.log(f.id, JSON.stringify(out.frames[f.id]));
}
await writeFile(FILE, JSON.stringify(out));
