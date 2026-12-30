import test from 'node:test';
import assert from 'node:assert/strict';
import { series, latest, fromKraken, context, braked, derivs, backtest } from '../signals.js';
const mk = f => Array.from({ length: 300 }, (_, i) => { const c = f(i), p = f(Math.max(0, i - 1)); return [i * 36e5, p, Math.max(c, p) + .1, Math.min(c, p) - .1, c, 1 + Math.abs(c - p)]; });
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
test('nur die ersten fuenf Signale zaehlen', () => {
  for (const x of series(up)) { assert.equal(x.votes.length, 9); assert.equal(x.sum, x.votes.slice(0, 5).reduce((a, b) => a + b, 0)); }
});
test('flacher Kurs gibt kein Signal', () => assert.equal(latest(mk(() => 100), 60).light, 0));
test('kein Blick in die Zukunft', () => {
  const w = mk(i => 100 + 10 * Math.sin(i / 9)), a = series(w), b = series(w.slice(0, 200));
  assert.deepEqual(a[199], b[199]);
});
test('laufende Kerze zaehlt nicht', () => assert.equal(fromKraken([[0, 1, 1, 1, 1], [3600, 1, 1, 1, 1]], 60, 7199e3).length, 1));
test('Umfeld bremst erst bei drei Gegenstimmen netto', () => {
  const der = { oiChg: .05, ls: 1, lsZ: -2, buy: .5 };
  const c = context({ funding: 0, etf5: 600e6, fng: 10, der, chg24: 0 });
  assert.deepEqual(c.map(x => x.dir), [0, 1, 1, 0, 1, 0]);
  assert.equal(braked(-1, c), true); assert.equal(braked(1, c), false); assert.equal(braked(0, c), false);
  assert.equal(braked(-1, context({ funding: 0, etf5: 600e6, fng: 10 })), false);
});
test('Open Interest: Kurseffekt wird herausgerechnet', () => {
  const d = (oiChg, chg24) => context({ der: { oiChg, ls: 1, lsZ: 0, buy: .5 }, chg24 })[0].dir;
  assert.equal(d(.05, .05), 0); assert.equal(d(.08, .03), 1); assert.equal(d(0, -.04), -1);
});
test('OKX-Daten: Spalten Verkauf, Kauf; laufende Stunde zaehlt nicht', () => {
  const n = 30, mk2 = f => ({ code: '0', data: Array.from({ length: n }, (_, i) => f(i)) });
  const d = derivs(mk2(i => ['0', i ? '100' : '110']), mk2(() => ['0', '2']), mk2(i => ['0', i ? '40' : '999', i ? '60' : '0']));
  assert.ok(Math.abs(d.oiChg - .1) < 1e-9 && d.lsZ === 0 && Math.abs(d.buy - .6) < 1e-9);
  assert.throws(() => derivs({ code: '1', msg: 'x' }, {}, {}));
});
test('Rueckblick: Short verdient im Fall, Kosten druecken', () => {
  const g = backtest(down, 0), n = backtest(down);
  assert.ok(g.ret > 0 && g.hold < 0 && n.ret < g.ret && n.maxdd <= 0);
});
