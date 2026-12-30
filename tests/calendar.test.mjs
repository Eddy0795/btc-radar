import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KINDS, upcoming, slimFF } from '../calendar.js';
const cal = JSON.parse(readFileSync(new URL('../data/calendar.json', import.meta.url)));
test('Kalenderdatei: bekannte Arten, sortiert, 64 Termine', () => {
  assert.equal(cal.events.length, 64);
  assert.ok(cal.events.every((e, i) => KINDS[e.k] && Date.parse(e.t) && (!i || e.t >= cal.events[i - 1].t)));
});
test('Sommerzeit: US-Termine passen in UTC', () => {
  const g = (k, d) => cal.events.find(e => e.k === k && e.t.startsWith(d)).t;
  assert.equal(g('cpi', '2027-01-13'), '2027-01-13T13:30Z'); assert.equal(g('cpi', '2027-07-14'), '2027-07-14T12:30Z');
  assert.equal(g('ecb', '2027-03-18'), '2027-03-18T13:15Z'); assert.equal(g('fed', '2027-03-17'), '2027-03-17T18:00Z');
});
test('Prognose und Verschiebung aus dem Wochenkalender', () => {
  const ff = slimFF([{ title: 'CPI y/y', country: 'USD', date: '2027-01-14T08:30:00-05:00', impact: 'High', forecast: '2.9%', previous: '3.0%' }, { title: 'CPI y/y', country: 'GBP', date: '2027-01-14T08:30:00-05:00' }]);
  assert.equal(ff.length, 1);
  const e = upcoming(cal, ff, Date.parse('2027-01-10')).find(x => x.kind === 'cpi');
  assert.ok(e.moved && e.forecast === '2.9%' && new Date(e.t).toISOString() === '2027-01-14T13:30:00.000Z');
});
test('Vergangene Termine fallen weg', () => assert.ok(upcoming(cal, [], Date.parse('2027-12-23')).length === 0));
