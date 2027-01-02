// What to buy and where: deals such as 1+1, price per unit and per day, and the cheapest split over shops with shipping. Pure functions.
import { planRate } from "./meds.mjs";

const money = (n) => Math.round(n * 100) / 100;

/** Packs paid for when `packs` are wanted under a deal "buy+free" (1+1, 2+1, 2+3). */
export function paidPacks(packs, deal = "") {
  const [buy, free] = deal.split("+").map(Number);
  if (!buy || !free) return packs;
  return Math.floor(packs / (buy + free)) * buy + Math.min(packs % (buy + free), buy);
}
/** Packs that arrive for the fewest paid: a deal's free packs are taken along. */
export const packsReceived = (packs, deal = "") => {
  let n = packs;
  while (paidPacks(n + 1, deal) === paidPacks(packs, deal)) n++;
  return n;
};
/** Price of one unit with the deal applied in full; null when price or pack size is unknown. */
export function unitPrice(offer, unitsPerPack) {
  const units = offer.units || unitsPerPack;
  if (!offer.price || !units) return null;
  const [buy, free] = (offer.deal || "").split("+").map(Number);
  return (offer.price * (buy && free ? buy / (buy + free) : 1)) / units;
}
/** Cheapest known price per unit and per day, from the offers or else the pack price. */
export function costs(m) {
  const own = m.packPrice ? [{ shop: m.source, price: m.packPrice }] : [];
  const priced = [...(m.offers ?? []), ...own].map((o) => ({ o, unit: unitPrice(o, m.unitsPerPack) })).filter((x) => x.unit != null).sort((a, b) => a.unit - b.unit);
  const best = priced[0];
  return best ? { shop: best.o.shop, priceChecked: best.o.checked || "", priceNote: best.o.note || "", perUnit: Math.round(best.unit * 10000) / 10000, costDay: money(best.unit * planRate(m)), costMonth: money(best.unit * planRate(m) * 30) }
    : { shop: "", priceChecked: "", priceNote: "", perUnit: null, costDay: null, costMonth: null };
}

/**
 * What self-bought items need to cover `days` beyond the reserve, and what each shop would charge.
 * `items`: dated items (with `left`). Shipping is added once per shop and dropped from its free-from amount.
 */
export function shoppingList(items, { days = 180, reserve = 30 } = {}) {
  const list = [], unknown = [];
  for (const m of items) {
    if (m.stopped || m.supply === "pharmacy") continue;
    const rate = planRate(m);
    if (m.left == null || !rate) { unknown.push({ id: m.id, name: m.name }); continue; }
    const units = Math.ceil(rate * (days + reserve + m.lead) - m.left);
    if (units <= 0) continue;
    const quotes = (m.offers ?? []).flatMap((o) => {
      const per = o.units || m.unitsPerPack;
      if (!o.price || !per) return [];
      const packs = packsReceived(Math.ceil(units / per), o.deal);
      return [{ shop: o.shop, url: o.url, deal: o.deal, packs, units: packs * per, cost: money(paidPacks(packs, o.deal) * o.price), shipping: o.shipping, freeFrom: o.freeFrom, checked: o.checked, note: o.note }];
    }).sort((a, b) => a.cost - b.cost);
    list.push({ id: m.id, name: m.name, strength: m.strength, units, now: m.state === "out" || m.state === "order", quotes });
  }
  const total = (chosen) => {
    const subtotal = money(chosen.reduce((s, q) => s + q.cost, 0));
    const ship = chosen.find((q) => q.shipping != null), free = chosen.find((q) => q.freeFrom != null);
    const shipping = !ship || (free && subtotal >= free.freeFrom) ? 0 : ship.shipping;
    return { subtotal, shipping, shippingKnown: !!ship, total: money(subtotal + shipping) };
  };
  const group = (pairs) => {
    const by = new Map();
    for (const [item, q] of pairs) by.set(q.shop, [...(by.get(q.shop) ?? []), { item, q }]);
    return [...by].map(([shop, rows]) => ({ shop, ...total(rows.map((r) => r.q)), lines: rows.map((r) => ({ id: r.item.id, name: r.item.name, packs: r.q.packs, cost: r.q.cost, deal: r.q.deal, url: r.q.url, checked: r.q.checked, note: r.q.note })) }));
  };
  const shops = [...new Set(list.flatMap((i) => i.quotes.map((q) => q.shop)))];
  const perShop = shops.map((shop) => group(list.flatMap((i) => i.quotes.filter((q) => q.shop === shop).slice(0, 1).map((q) => [i, q])))[0])
    .map((s) => ({ ...s, covers: s.lines.length, of: list.length })).sort((a, b) => b.covers - a.covers || a.total - b.total);
  const split = group(list.filter((i) => i.quotes.length).map((i) => [i, i.quotes[0]]));
  return { days, reserve, items: list, unknown, perShop, split, splitTotal: money(split.reduce((s, x) => s + x.total, 0)) };
}
