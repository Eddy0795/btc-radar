import test from 'node:test';
import assert from 'node:assert/strict';
import { walls, liquidations } from '../levels.js';
test('Orderwand wird boersenuebergreifend summiert, falsche Seite ignoriert', () => {
  const a = { bids: [['99', '1'], ['97', '10'], ['50', '999']], asks: [['101', '1'], ['104', '20'], ['98', '500']] };
  const w = walls([a, a], 100), ask = w.filter(x => x.side === 'ask'), bid = w.filter(x => x.side === 'bid');
  assert.ok(Math.abs(ask[0].price - 104) < 1e-9 && ask[0].usd === 104 * 40);
  assert.ok(Math.abs(bid[0].price - 97) < 1e-9 && bid[0].usd === 97 * 20);
  assert.ok(bid.every(x => x.price > 87));
});
const H = 36e5, row = (i, h, l, c) => [i * H, c, h, l, c], oi = a => a.map((q, i) => [String(i * H), String(q)]).reverse();
test('Neue Positionen ergeben Zonen auf beiden Seiten', () => {
  const l = liquidations(oi([1e6, 2e6]), [row(0, 100, 100, 100), row(1, 100, 100, 100)], 100);
  assert.ok(l.some(x => x.side === 'long' && Math.abs(x.price - 90.5) < .01) && l.some(x => x.side === 'short' && Math.abs(x.price - 109.5) < .01));
});
test('Vom Kurs erreichte Zonen verschwinden, fallendes OI verkleinert', () => {
  const l = liquidations(oi([1e6, 2e6, 2e6 * .95]), [row(0, 100, 100, 100), row(1, 100, 100, 100), row(2, 100, 95, 100)], 100);
  assert.ok(l.filter(x => x.side === 'long').every(x => x.price < 95));
  const far = l.find(x => Math.abs(x.price - 90.5) < .01); assert.ok(Math.abs(far.usd - .35 * 1e6 * .95 * .905) < 1);
});
