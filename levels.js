// Kursmarken: grosse Orders aus Spot-Orderbuechern und geschaetzte
// Liquidationszonen. Von App und GitHub-Lauf gemeinsam benutzt.
export const LV = {
  step: 0.005,   // Liquidationszonen in 0,5-%-Schritten zusammenfassen
  wall: 0.002,   // Orders in 0,2-%-Schritten
  near: 0.004,   // naeher am Kurs liegen normale Marktmacher-Orders
  range: 0.12,   // nur Marken bis 12 % vom Kurs
  top: 3,        // Marken je Seite und Art
  mmr: 0.005,    // Erhaltungsmarge
  lev: [[10, .35], [25, .35], [50, .2], [100, .1]], // ANNAHME: Verteilung der Hebel
};
// Nur Boersen mit vollstaendigem Orderbuch. Kraken und OKX liefern nur Orders
// nah am Kurs und wuerden diese Marken kuenstlich gross machen.
export const BOOKS = {
  Coinbase: ['https://api.exchange.coinbase.com/products/BTC-USD/book?level=2', j => j],
  Bitstamp: ['https://www.bitstamp.net/api/v2/order_book/btcusd/', j => j],
};
// Staerkste Felder, ohne direkte Nachbarn eines schon gewaehlten
function strongest(m, n) {
  const out = [];
  for (const [k, e] of [...m].sort((a, b) => b[1].usd - a[1].usd)) {
    if (out.length === n) break;
    if (out.every(o => Math.abs(o.k - k) > 1)) out.push({ k, ...e });
  }
  return out;
}
const field = (p, price, step) => Math.floor(Math.log(p / price) / step);
function add(m, k, p, usd) {
  const e = m.get(k) || { usd: 0, pv: 0 };
  e.usd += usd; e.pv += p * usd; m.set(k, e);
}
const level = (type, side) => e => ({ type, side, price: e.pv / e.usd, usd: e.usd });

export function walls(books, price) {
  const res = [];
  for (const [side, key] of [['ask', 'asks'], ['bid', 'bids']]) {
    const m = new Map();
    for (const b of books) for (const r of b[key]) {
      const p = +r[0], q = +r[1];
      if (!(p > 0 && q > 0) || Math.abs(p / price - 1) > LV.range || Math.abs(p / price - 1) < LV.near || (side === 'ask' ? p < price : p > price)) continue;
      add(m, field(p, price, LV.wall), p, p * q);
    }
    res.push(...strongest(m, LV.top).map(level('order', side)));
  }
  return res;
}

// oi: OKX [ts, Dollar, ...] neu -> alt; rows: Stundenkerzen alt -> neu.
// Waechst das Open Interest, entstehen neue Positionen etwa zum Kurs dieser
// Stunde. Sinkt es, werden alle anteilig kleiner. Vom Kurs erreichte Zonen
// sind abgeraeumt.
export function liquidations(oi, rows, price) {
  const c = new Map(rows.map(r => [r[0], r])); let pos = [], prev = null;
  for (const x of [...oi].reverse()) {
    const r = c.get(+x[0]);
    if (!r) continue;
    const coins = x[1] / r[4];
    pos = pos.filter(p => (p.side === 'long' ? r[3] > p.liq : r[2] < p.liq));
    if (prev && coins > prev) {
      const e = (r[2] + r[3] + r[4]) / 3;
      for (const [L, w] of LV.lev) {
        const q = (coins - prev) * w, f = 1 / L - LV.mmr;
        pos.push({ side: 'long', liq: e * (1 - f), q }, { side: 'short', liq: e * (1 + f), q });
      }
    } else if (prev) for (const p of pos) p.q *= coins / prev;
    prev = coins;
  }
  const res = [];
  for (const side of ['short', 'long']) {
    const m = new Map();
    for (const p of pos) if (p.side === side && Math.abs(p.liq / price - 1) <= LV.range && (side === 'short' ? p.liq > price : p.liq < price)) add(m, field(p.liq, price, LV.step), p.liq, p.q * p.liq);
    res.push(...strongest(m, LV.top).map(level('liq', side)));
  }
  return res;
}

export async function loadLevels(get, log = () => {}) {
  const now = Date.now(), H = 36e5, names = [], books = [];
  const [k, oi] = await Promise.all([get('https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=60'), get('https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-volume?ccy=BTC&period=1H'),
    ...Object.entries(BOOKS).map(async ([n, [u, f]]) => {
      try {
        const b = f(await get(u));
        if (!(b?.bids?.length && b?.asks?.length)) throw new Error('leeres Orderbuch');
        books.push(b); names.push(n);
        log(`        ${n}: ${b.bids.length}/${b.asks.length} Stufen, ${(JSON.stringify(b).length / 1e6).toFixed(2)} MB, bis ${b.bids.at(-1)[0]} / ${b.asks.at(-1)[0]}`);
      } catch (e) { log(`        ${n}: ${e.message}`); }
    })]);
  if (k.error?.length) throw new Error(k.error[0]);
  const rows = Object.entries(k.result).find(([x]) => x !== 'last')[1].map(r => [r[0] * 1000, +r[1], +r[2], +r[3], +r[4]]), price = rows.at(-1)[4];
  // laufende Stunde weglassen: ihr Open Interest gehoert zum Stundenbeginn
  const liq = liquidations(oi.data.filter(x => +x[0] + H <= now), rows, price).filter(l => rows.at(-1)[2] < l.price || rows.at(-1)[3] > l.price);
  if (!books.length) throw new Error('kein Orderbuch erreichbar');
  return { at: now, price, books: names.sort(), list: [...walls(books, price), ...liq] };
}
