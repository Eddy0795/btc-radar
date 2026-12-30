import test from 'node:test';
import assert from 'node:assert/strict';
import { series, latest, fromKraken, context, braked, backtest } from '../signals.js';
const mk = f => Array.from({ length: 300 }, (_, i) => { const c = f(i), p = f(Math.max(0, i - 1)); return [i * 36e5, p, Math.max(c, p) + .1, Math.min(c, p) - .1, c]; });
const up = mk(i => 100 * 1.002 ** (i + i * i / 600)), down = mk(i => 200 / 1.002 ** i);
test('steigend = Long, fallend = Short', () => {
  assert.equal(latest(up, 60).light, 1); assert.ok(series(down)[200].light === -1);
});
test('Signal haelt, bis die Mehrheit weg ist', () => {
  const s = series(mk(i => 100 + 12 * Math.sin(i / 11) + 3 * Math.sin(i / 2)));
  for (let i = 1; i < s.length; i++) {
    if (s[i].light) assert.ok(s[i].sum * s[i].light > 0);
    if (Math.abs(s[i].sum) >= 3) assert.equal(s[i].light, Math.sign(s[i].sum));
  }
});
test('flacher Kurs gibt kein Signal', () => assert.equal(latest(mk(() => 100), 60).light, 0));
test('kein Blick in die Zukunft', () => {
  const w = mk(i => 100 + 10 * Math.sin(i / 9)), a = series(w), b = series(w.slice(0, 200));
  assert.deepEqual(a[199], b[199]);
});
test('laufende Kerze zaehlt nicht', () => assert.equal(fromKraken([[0, 1, 1, 1, 1], [3600, 1, 1, 1, 1]], 60, 7199e3).length, 1));
test('Umfeld bremst nur bei zwei Gegenstimmen', () => {
  const c = context({ funding: 0, etf5: 600e6, fng: 10 });
  assert.deepEqual(c.map(x => x.dir), [0, 1, 1]);
  assert.equal(braked(-1, c), true); assert.equal(braked(1, c), false); assert.equal(braked(0, c), false);
  assert.equal(braked(-1, context({ funding: 0, etf5: 0, fng: 10 })), false);
});
test('Rueckblick: Short verdient im Fall, Kosten druecken', () => {
  const g = backtest(down, 0), n = backtest(down);
  assert.ok(g.ret > 0 && g.hold < 0 && n.ret < g.ret && n.maxdd <= 0);
});
