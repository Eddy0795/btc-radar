import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyFunding, withIntervals, merge, parseCoinglass, parseSoso, H } from '../scripts/lib.mjs';
const T = Date.UTC(2026, 11, 27);

test('stuendliche und 8h-Raten werden vergleichbar', () => {
  assert.deepEqual(dailyFunding([[T, '0.0000125', 1], [T + H, '0.0000125', 1]]), [['2026-12-27', 0.0001]]);
  assert.deepEqual(dailyFunding([[T, '0.0001', 8]]), [['2026-12-27', 0.0001]]);
});
test('Intervall wird aus Zeitstempeln erkannt', () => {
  assert.deepEqual(withIntervals([[T + 8 * H, 'b'], [T, 'a'], [T + 12 * H, 'c']]).map(r => r[2]), [8, 8, 4]);
});
test('merge behaelt vollstaendigen Grenztag und ueberschreibt neuere', () => {
  assert.deepEqual(merge([['a', 1], ['b', 2]], [['a', 9], ['b', 8], ['c', 7]], { keepFirst: true }), [['a', 1], ['b', 8], ['c', 7]]);
});
test('CoinGlass: fehlend ist nicht null, Fehlercode wirft', () => {
  assert.deepEqual(parseCoinglass({ code: '0', data: [{ timestamp: T, flow_usd: -5 }, { timestamp: T + 24 * H }] }), [['2026-12-27', -5]]);
  assert.throws(() => parseCoinglass({ code: '401', msg: 'key' }), /key/);
});
test('SoSoValue: sortiert, ungemeldeter juengster Tag entfaellt', () => {
  const a = [{ date: '2026-12-24', total_net_inflow: 0 }, { date: '2026-12-23', total_net_inflow: 3 }, { date: '2026-12-22', total_net_inflow: '-2' }];
  const want = [['2026-12-22', -2], ['2026-12-23', 3]];
  assert.deepEqual(parseSoso(a), want);
  assert.deepEqual(parseSoso({ code: 0, data: a }), want);
});
