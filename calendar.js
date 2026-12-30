// Nur die Termine, die Bitcoin erfahrungsgemaess am staerksten bewegen.
// Daten: data/calendar.json (Fed, BLS, BEA, EZB, Eurostat). Prognosen und
// kurzfristige Verschiebungen: Wochenkalender von Forex Factory.
export const KINDS = {
  fed: { land: 'USA', name: 'Fed-Zinsentscheid', info: 'Pressekonferenz 30 Minuten später', ff: /^Federal Funds Rate$/, cur: 'USD' },
  cpi: { land: 'USA', name: 'Inflation (CPI)', info: 'Höher als erwartet belastet meist', ff: /^CPI y\/y$/, cur: 'USD' },
  nfp: { land: 'USA', name: 'Arbeitsmarktbericht (NFP)', info: 'Neue Stellen und Arbeitslosenquote', ff: /^Non-Farm Employment Change$/, cur: 'USD' },
  pcegdp: { land: 'USA', name: 'PCE-Inflation und BIP (1. Schätzung)', info: 'Das bevorzugte Inflationsmaß der Fed', ff: /^Core PCE Price Index m\/m$/, cur: 'USD' },
  pce: { land: 'USA', name: 'PCE-Inflation', info: 'Das bevorzugte Inflationsmaß der Fed', ff: /^Core PCE Price Index m\/m$/, cur: 'USD' },
  ecb: { land: 'Eurozone', name: 'EZB-Zinsentscheid', info: 'Pressekonferenz 30 Minuten später', ff: /^Main Refinancing Rate$/, cur: 'EUR' },
  hicp: { land: 'Eurozone', name: 'Inflation, Schnellschätzung', info: 'Wichtig für den Kurs der EZB', ff: /^(CPI Flash Estimate y\/y|Core CPI Flash Estimate y\/y)$/, cur: 'EUR' },
};
// Wochenkalender auf die Felder kuerzen, die gebraucht werden
export const slimFF = list => list.filter(e => ['USD', 'EUR'].includes(e.country) && Object.values(KINDS).some(k => k.cur === e.country && k.ff.test(e.title)))
  .map(e => ({ title: e.title, country: e.country, t: Date.parse(e.date), forecast: e.forecast || '', previous: e.previous || '' })).filter(e => e.t);
export function upcoming(cal, ff, now) {
  return cal.events.map(e => {
    const k = KINDS[e.k]; let t = Date.parse(e.t);
    const f = (ff || []).filter(x => x.country === k.cur && k.ff.test(x.title) && Math.abs(x.t - t) < 3 * 864e5)[0];
    const moved = !!f && Math.abs(f.t - t) > 30 * 60e3;
    if (moved) t = f.t;
    return { ...k, kind: e.k, t, moved, forecast: f?.forecast || '', previous: f?.previous || '' };
  }).filter(e => e.t > now - 36e5).sort((a, b) => a.t - b.t);
}
