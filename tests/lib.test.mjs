import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyFunding, fourHourly, venueRates, withIntervals, merge, parseCoinglass, parseSoso, H } from '../scripts/lib.mjs';
const T = Date.UTC(2026, 11, 27);

test('stuendliche und 8h-Raten werden vergleichbar', () => {
  assert.deepEqual(dailyFunding([[T, '0.0000125', 1], [T + H, '0.0000125', 1]]), [['2026-12-27', 0.0001]]);
  assert.deepEqual(dailyFunding([[T, '0.0001', 8]]), [['2026-12-27', 0.0001]]);
});
test('4h-Raster: 8h-Zahlung fuellt zwei Felder, laufende Rate den Rest', () => {
  assert.deepEqual(fourHourly([[T + 8 * H, '0.0001', 8]], 0.0002, T + 13 * H), [[T, 0.0001], [T + 4 * H, 0.0001], [T + 8 * H, 0.0002], [T + 12 * H, 0.0002]]);
});
test('4h-Raster: Stundenraten werden je Feld gemittelt', () => {
  const rows = [1, 2, 3, 4, 5].map(i => [T + i * H + 57, i < 5 ? '0.00001' : '0.00003', 1]);
  assert.deepEqual(fourHourly(rows, null, T + 5 * H), [[T, 0.00008], [T + 4 * H, 0.00024]]);
});
test('Binance/Bybit aus Hyperliquid: normiert, fehlende Boerse entfaellt', () => {
  const j = [['ETH', []], ['BTC', [['BinPerp', { fundingRate: '0.0001' }], ['HlPerp', { fundingRate: '1' }], ['BybitPerp', { fundingRate: '0.0001', fundingIntervalHours: 4 }]]]];
  assert.deepEqual(venueRates(j), { binance: 0.0001, bybit: 0.0002 });
  assert.deepEqual(venueRates([['BTC', [['BinPerp', null]]]]), {});
  assert.deepEqual(venueRates(null), {});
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
