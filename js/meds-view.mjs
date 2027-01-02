// The Health page's other parts: ingredient totals, shopping list, latest intake entries, the intake import and the extra form fields.
// The server does the sums; this only draws them.
import { html, nothing } from "/shared/js/view.mjs";
import { toast } from "/shared/js/feedback.mjs";
import { tileView } from "/shared/js/parts.mjs";
import { shrinkImage } from "/shared/js/image.mjs";
import { t as tl, locale } from "./i18n.mjs";

const V = { totals: null, shop: null, days: 180, preview: null, call: null, render: () => {}, reload: async () => {} };
export const initMeds = (call, render, reload) => Object.assign(V, { call, render, reload });
export async function loadMeds() {
  [V.totals, V.shop] = await Promise.all([V.call("GET", "meds/totals"), V.call("GET", `meds/shopping?days=${V.days}`)]);
}
const fail = (e) => toast(tl("medFailed", { reason: e.message }), { tone: "bad" });
const num = (n) => new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 }).format(n);
const euro = (n) => new Intl.NumberFormat(locale(), { style: "currency", currency: "EUR" }).format(n);
const link = (url, text) => (url ? html`<a href=${url} target="_blank" rel="noopener noreferrer">${text}</a>` : text);

/** Where a price comes from: never shown as checked at the shop. */
export const priceInfo = (checked, note) => html`<div class="muted small">${tl("medUnverified")}${note ? ` · ${note}` : ""}${checked ? ` · ${checked}` : ""}</div>`;

/* ---------- form ---------- */
const lines = (rows, keys) => (rows ?? []).map((r) => keys.map((k) => r[k] ?? "").join("; ")).join("\n");
const ING = ["name", "amount", "unit"], OFF = ["shop", "price", "units", "deal", "shipping", "freeFrom", "url", "checked", "note"];
const parse = (text, keys) => String(text ?? "").split("\n").map((l) => l.split(";").map((p) => p.trim())).filter((p) => p[0])
  .map((p) => Object.fromEntries(keys.map((k, i) => [k, ["amount", "price", "units", "shipping", "freeFrom"].includes(k) ? (p[i] ? Number(p[i].replace(",", ".")) : "") : p[i] ?? ""])));

/** The form's text areas as the lists the server stores. */
export const readExtra = (f) => ({
  ingredients: parse(f.get("ingredientLines"), ING),
  offers: parse(f.get("offerLines"), OFF),
  assumptions: String(f.get("assumptionLines") ?? "").split("\n").map((a) => a.trim()).filter(Boolean),
});
const area = (name, label, value) => html`<label class="wide">${label}<textarea class="input" name=${name} rows="3" .value=${value}></textarea></label>`;
export const extraFields = (m, field) => html`
  ${field("brand", tl("medBrand"))}${field("purpose", tl("medPurpose"))}${field("slot", tl("medSlot"))}${field("planPerDay", tl("medPlanPerDay"), "number")}
  ${field("unitsPerPack", tl("medUnitsPerPack"), "number")}${field("packPrice", tl("medPackPrice"), "number")}
  <label>${tl("medSupply")}<select class="select" name="supply"><option value="self" ?selected=${m.supply !== "pharmacy"}>${tl("medSupplySelf")}</option><option value="pharmacy" ?selected=${m.supply === "pharmacy"}>${tl("medSupplyPharmacy")}</option></select></label>
  ${field("pharmacyStock", tl("medPharmacyStock"), "number")}${field("pharmacyCounted", tl("medPharmacyCounted"), "date")}${field("pharmacyUntil", tl("medPharmacyUntil"), "date")}
  ${field("place", tl("medPlace"))}
  ${area("ingredientLines", tl("medIngredients"), lines(m.ingredients, ING))}
  ${area("offerLines", tl("medOffers"), lines(m.offers, OFF))}
  ${area("assumptionLines", tl("medAssumptions"), (m.assumptions ?? []).join("\n"))}
  <label><input type="checkbox" name="confirm" .checked=${!!m.confirm}> ${tl("medIsConfirm")}</label>`;

/* ---------- photos ---------- */
/** The item's photos in the edit form; `m` is the form's own copy, so typed text stays. */
export function photoBlock(m) {
  if (!m.id) return nothing;
  const add = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try { const { photo } = await V.call("POST", "meds/photos", { id: m.id, data: await shrinkImage(file) }); m.photos = [...(m.photos ?? []), photo]; V.render(); } catch (err) { fail(err); }
  };
  const drop = async (photo) => {
    try { await V.call("POST", "meds/photos/remove", { id: m.id, photo }); m.photos = m.photos.filter((p) => p !== photo); V.render(); } catch (err) { fail(err); }
  };
  return html`<div class="wide sub">${(m.photos ?? []).map((p) => html`<span><img class="photo photo--lg" width="192" height="144" loading="lazy" decoding="async" alt=${m.name} src=${`api/meds/photos/${p}`}>
    <button class="btn btn--ghost btn--sm" type="button" @click=${() => drop(p)}>${tl("medUndo")}</button></span>`)}
    <label>${tl("medPhoto")} <input class="input" type="file" accept="image/png,image/jpeg,image/webp" @change=${add}></label></div>`;
}

/* ---------- totals ---------- */
const LEVEL = { over: ["bad", "medOver"], near: ["warn", "medNear"], ok: ["good", "medBelow"], none: ["muted", "medNoLevel"] };
const totalRow = (r) => html`<tr>
  <td>${r.name}</td><td class="r">${num(r.planned)} ${r.unit}</td><td class="r">${num(r.actual)} ${r.unit}</td>
  <td class="r">${r.max == null ? "–" : html`${num(r.max)} ${r.unit}${r.scope === "upper" ? nothing : html`<div class="muted small">${tl(r.scope === "safe" ? "medLimitSafe" : "medLimitSupplement")}</div>`}`}</td>
  <td><span class="badge badge--${LEVEL[r.state][0]}">${tl(LEVEL[r.state][1])}${r.share == null ? "" : ` ${r.share}%`}</span></td>
  <td class="small">${r.items.map((i) => i.name).join(", ")}${r.overlap ? html`<div><span class="badge badge--info">${tl("medOverlap", { n: r.items.length })}</span></div>` : nothing}</td></tr>`;

export function totalsSection() {
  const t = V.totals;
  if (!t || (!t.rows.length && !t.missing.length && !t.cautions.length)) return nothing;
  return tileView(tl("medTotals"), html`
    ${t.rows.length ? html`<div class="table-wrap"><table class="ui-table"><thead><tr><th>${tl("medIngredient")}</th><th class="r">${tl("medPlanned")}</th><th class="r">${tl("medActual")}</th><th class="r">${tl("medLimit")}</th><th></th><th>${tl("medIn")}</th></tr></thead>
      <tbody>${t.rows.map(totalRow)}</tbody></table></div>` : nothing}
    ${t.missing.length ? html`<p class="muted small">${tl("medNoIngredients", { names: t.missing.join(", ") })}</p>` : nothing}
    ${t.cautions.length ? html`<h3>${tl("medCautions")}</h3><ul>${t.cautions.map((i) => html`<li>${i.items.join(" + ")}: ${i.text} (${link(i.source, tl("medSource"))})</li>`)}</ul>` : nothing}
    ${t.options.length ? html`<h3>${tl("medOptions")}</h3><ul>${t.options.map((o) => html`<li>${o.for}: ${link(o.url, o.name)}${o.price == null ? "" : ` · ${euro(o.price)}`} ${o.note}</li>`)}</ul>` : nothing}
    ${t.questions.length ? html`<h3>${tl("medQuestions")}</h3><ul>${t.questions.map((q) => html`<li>${q}</li>`)}</ul>` : nothing}
    ${t.interactions.length ? html`<h3>${tl("medInteractions")}</h3><ul>${t.interactions.map((i) => html`<li>${i.items.join(" + ")}: ${i.text} (${link(i.source, tl("medSource"))})</li>`)}</ul>` : nothing}
    <p class="small">${link(t.source, tl("medSource"))}</p>`, { sub: tl("medTotalsSub") });
}

/* ---------- shopping ---------- */
const shopTable = (rows) => html`<div class="table-wrap"><table class="ui-table"><thead><tr><th>${tl("medShop")}</th><th class="r">${tl("medTotal")}</th><th class="r">${tl("medShipping")}</th><th>${tl("medName")}</th></tr></thead>
  <tbody>${rows.map((s) => html`<tr><td>${s.shop}${s.of ? html`<div class="muted small">${tl("medCovers", { covers: s.covers, of: s.of })}</div>` : nothing}</td>
    <td class="r">${euro(s.total)}</td><td class="r">${s.shippingKnown ? euro(s.shipping) : tl("medShippingUnknown")}</td>
    <td class="small">${s.lines.map((l) => html`<div>${link(l.url, l.name)}: ${tl("medPacks", { n: l.packs })} ${l.deal} · ${euro(l.cost)}${priceInfo(l.checked, l.note)}</div>`)}</td></tr>`)}</tbody></table></div>`;

async function setDays(e) {
  V.days = Number(e.target.value) || 180;
  try { V.shop = await V.call("GET", `meds/shopping?days=${V.days}`); V.render(); } catch (err) { fail(err); }
}
/** The pharmacy's own letters and notes in the Documents app, matched on the sender's name. */
function pharmacyDocs(pharmacy, docs) {
  const rows = docs.filter((d) => d.correspondent && pharmacy.some((m) => m.source.toLowerCase().includes(d.correspondent.toLowerCase())));
  return rows.length ? html`<ul>${rows.slice(0, 10).map((d) => html`<li>${d.date} · <a href="/documents/">${d.title}</a></li>`)}</ul>` : nothing;
}
export function shoppingSection(items, docs = []) {
  const s = V.shop;
  if (!s) return nothing;
  const pharmacy = items.filter((m) => m.supply === "pharmacy" && !m.stopped);
  const orderPage = pharmacy.find((m) => m.link)?.link;
  return html`${tileView(tl("medShopping"), html`
      <label>${tl("medDays")} <select class="select" @change=${setDays}>${[90, 180, 365, 730].map((d) => html`<option value=${d} ?selected=${d === V.days}>${d}</option>`)}</select></label>
      ${s.items.length ? html`<ul>${s.items.map((i) => html`<li>${i.name} ${i.strength}: ${tl("medUnits", { n: i.units })}${i.quotes.length ? nothing : html` <span class="muted">(${tl("medNoOffer")})</span>`}</li>`)}</ul>` : html`<p>${tl("medNothingToBuy")}</p>`}
      ${s.split.length ? html`<h3>${tl("medSplit")}: ${euro(s.splitTotal)}</h3>${shopTable(s.split)}<h3>${tl("medPerShop")}</h3>${shopTable(s.perShop)}` : nothing}
      ${s.unknown.length ? html`<p class="muted small">${tl("medUnknownStock", { names: s.unknown.map((u) => u.name).join(", ") })}</p>` : nothing}`, { sub: tl("medShoppingSub") })}
    ${pharmacy.length ? tileView(tl("medPharmacyList"), html`<ul>${pharmacy.map((m) => html`<li>${m.name} ${m.strength}: ${m.orderBy ? new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(m.orderBy)) : "–"}</li>`)}</ul>
      ${pharmacyDocs(pharmacy, docs)}
      ${orderPage ? html`<p>${link(orderPage, tl("medPharmacyOrders"))}</p>` : nothing}`, { sub: tl("medPharmacyListSub") }) : nothing}`;
}

/* ---------- log, import, export ---------- */
async function undo(entry) {
  try { await V.call("POST", "meds/log/undo", { entry }); await V.reload(); } catch (e) { fail(e); }
}
export const recentSection = (recent) => (recent?.length ? tileView(tl("medRecent"), html`<ul>${recent.map((r) => html`<li>${r.day} · ${r.name} ${r.strength} · ${tl(r.kind === "took" ? "medTook" : r.kind === "extra" ? "medExtra" : "medSkipped")}
  <button class="btn btn--ghost btn--sm" type="button" @click=${() => undo(r.id)}>${tl("medUndo")}</button></li>`)}</ul>`, { sub: tl("medRecentSub") }) : nothing);

async function bring(apply) {
  try {
    const r = await V.call("POST", "meds/import", { apply });
    V.preview = apply ? null : r;
    if (apply) { toast(tl("medImportDone")); await V.reload(); } else V.render();
  } catch (e) { fail(e); }
}
export const importSection = () => tileView(tl("medImport"), html`
  <div class="sub"><button class="btn btn--ghost" type="button" @click=${() => bring(false)}>${tl("medImportPreview")}</button>
    ${V.preview ? html`<button class="btn" type="button" @click=${() => bring(true)}>${tl("medImportApply")}</button>` : nothing}</div>
  ${V.preview ? html`<p role="status">${tl("medImportResult", { add: V.preview.add.join(", ") || "0", change: V.preview.change.join(", ") || "0", confirm: V.preview.confirm.join(", ") || "0" })}</p>` : nothing}`, { sub: tl("medImportSub") });

export async function exportFile() {
  const data = await V.call("GET", "meds/export");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  a.download = `health-${data.exported}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}
