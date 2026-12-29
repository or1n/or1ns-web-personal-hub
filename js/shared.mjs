// The shared records on the hub page: suggested names, organisations, products and prices, category names, links and values.
import { html, nothing } from "/shared/js/view.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { toast } from "/shared/js/feedback.mjs";
import { tileView } from "/shared/js/parts.mjs";
import { t as tl, locale } from "./i18n.mjs";

const KINDS = ["shop", "pharmacy", "carer", "insurer", "government", "employer", "garage", "bank", "person", "other"];
const S = { profile: "", parties: [], products: [], categories: [], links: [], params: [], suggestions: [], error: "", busy: false };
let call, redraw = () => {};
/** Finance's own category names, read from the running Finance app. */
let financeWords = {};
const FINANCE_STRINGS = "/finance/js/i18n-strings.mjs";

const money = (c) => (c === null || c === undefined ? "–" : new Intl.NumberFormat(locale(), { style: "currency", currency: "EUR" }).format(c / 100));
const dutch = () => locale().startsWith("nl");
/** A category's name: the owner's own, else the one Finance shows. */
const catName = (c, lang = dutch() ? "nl" : "en") => (lang === "nl" ? c.nameNl : c.nameEn) || financeWords[lang]?.cat?.[c.key] || c.key;
const q = (path) => `hub/${path}${S.profile ? `${path.includes("?") ? "&" : "?"}profile=${encodeURIComponent(S.profile)}` : ""}`;

/** @param {(method: string, path: string, body?: unknown) => Promise<any>} api @param {() => void} render */
export async function loadShared(api, render) {
  call = api; redraw = render;
  financeWords = (await import(FINANCE_STRINGS).catch(() => ({}))).STRINGS ?? {};
  await reload();
}
async function reload() {
  try {
    const p = await call("GET", q("parties"));
    S.profile = p.profile; S.parties = p.parties;
    const [products, categories, links, params] = await Promise.all(["products", "categories", "links", "params"].map((n) => call("GET", q(n))));
    Object.assign(S, { products: products.products, categories: categories.categories, links: links.links, linkTotal: links.total, params: params.params, error: "" });
    redraw();
    S.suggestions = (await call("GET", q("suggestions"))).suggestions;
  } catch (e) { S.error = tl("shFailed", { reason: e.message }); }
  redraw();
}
async function change(path, body) {
  try { await call("POST", q(path), body); await reload(); return true; }
  catch (e) { toast(tl("shFailed", { reason: e.message }), { tone: "bad" }); return false; }
}
const formData = (e) => { e.preventDefault(); return Object.fromEntries(new FormData(e.target)); };
async function add(e, path, shape) {
  const form = e.target, body = shape(formData(e));
  if (await change(path, body)) form.reset();
}
async function remove(path, id, name) {
  if (await ask({ title: tl("shDeleteAsk", { name }) })) await change(path, { id });
}
async function price(p) {
  const shop = await ask({ title: p.nameEn, input: { label: tl("shShop"), value: p.shop ?? "" } });
  if (!shop) return;
  const euros = await ask({ title: p.nameEn, input: { label: tl("shPrice"), value: "", type: "number" } });
  if (euros === false || euros === null || euros === "") return;
  await change("offer", { product: p.id, shop, cents: Math.round(Number(euros) * 100), seenAt: new Date().toLocaleDateString("sv-SE") });
}
async function rename(c) {
  const nameNl = await ask({ title: c.key, input: { label: tl("shNameNl"), value: catName(c, "nl") } });
  if (!nameNl) return;
  const nameEn = await ask({ title: c.key, input: { label: tl("shNameEn"), value: catName(c, "en") } });
  if (nameEn) await change("category", { key: c.key, nameNl, nameEn });
}
async function spelling(p) {
  const alias = await ask({ title: p.name, input: { label: tl("shSpelling"), value: "" } });
  if (alias) await change("party/alias", { party: p.id, alias });
}
async function exportFile() {
  const data = await call("GET", q("export"));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  a.download = "personal-hub.json";
  a.click();
  URL.revokeObjectURL(a.href);
}
async function importFile(e) {
  const input = e.target, file = input.files?.[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const { counts } = await call("POST", q("import"), { data, apply: false });
    if (await ask({ title: tl("shImportAsk", counts) })) await change("import", { data, apply: true });
  } catch (x) { toast(tl("shFailed", { reason: x.message }), { tone: "bad" }); }
  input.value = "";
}

const kindSelect = (name, value) => html`<select class="input" name=${name} aria-label=${tl("shKind")}>${KINDS.map((k) => html`<option value=${k} ?selected=${k === value}>${tl(`kind_${k}`)}</option>`)}</select>`;
const field = (name, label, extra = {}) => html`<label class="field"><span class="field__label">${label}</span><input class="input" name=${name} type=${extra.type ?? "text"} maxlength="120" ?required=${extra.required}></label>`;
const smallButton = (label, fn) => html`<button class="btn btn--ghost btn--sm" type="button" @click=${fn}>${label}</button>`;

const answer = (e, name) => { const d = formData(e); change("suggestion", { name, yes: true, kind: d.kind }); };
const suggestions = () => (S.suggestions.length ? tileView(tl("shSuggestions"), html`
  <div class="table-wrap"><table class="ui-table" data-steady="x"><thead><tr><th>${tl("medName")}</th><th>${tl("shKind")}</th><th></th></tr></thead>
    <tbody>${S.suggestions.map((s, i) => html`<tr><td>${s.name} <span class="muted small">${s.apps.map((a) => tl(`app_${a}`)).join(", ")} · ${s.n}×</span></td>
      <td><form id=${`sug${i}`} @submit=${(e) => answer(e, s.name)}>${kindSelect("kind", "shop")}</form></td>
      <td class="r"><button class="btn btn--sm" type="submit" form=${`sug${i}`}>${tl("shAdd")}</button> ${smallButton(tl("shNo"), () => change("suggestion", { name: s.name, yes: false, kind: "" }))}</td></tr>`)}</tbody></table></div>`, { sub: tl("shSuggestionsSub") }) : nothing);

const parties = () => tileView(tl("shParties"), html`
  ${S.parties.length ? html`<div class="table-wrap"><table class="ui-table" data-steady="x"><thead><tr><th>${tl("medName")}</th><th>${tl("shKind")}</th><th>${tl("shSpellings")}</th><th></th></tr></thead>
    <tbody>${S.parties.map((p) => html`<tr><td>${p.url ? html`<a href=${p.url} target="_blank" rel="noopener noreferrer">${p.name}</a>` : p.name}</td><td>${tl(`kind_${p.kind}`)}</td><td>${p.aliases.join(", ")}</td>
      <td class="r">${smallButton(tl("shSpelling"), () => spelling(p))} ${smallButton(tl("medDelete"), () => remove("party/delete", p.id, p.name))}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">${tl("shNoParties")}</p>`}
  <form class="cluster" @submit=${(e) => add(e, "party", (d) => d)}>${field("name", tl("medName"), { required: true })}${kindSelect("kind", "shop")}${field("url", tl("shWeb"))}<button class="btn" type="submit">${tl("shAdd")}</button></form>`,
  { sub: tl("shPartiesSub") });

const products = () => tileView(tl("shProducts"), html`
  ${S.products.length ? html`<div class="table-wrap"><table class="ui-table" data-steady="x"><thead><tr><th>${tl("medName")}</th><th>${tl("shLastPrice")}</th><th></th></tr></thead>
    <tbody>${S.products.map((p) => html`<tr><td>${locale().startsWith("nl") ? p.nameNl : p.nameEn} <span class="muted small">${p.brand}</span></td><td>${money(p.cents)} <span class="muted small">${p.shop ?? ""}</span></td>
      <td class="r">${smallButton(tl("shAddPrice"), () => price(p))} ${smallButton(tl("medDelete"), () => remove("product/delete", p.id, p.nameEn))}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">${tl("shNoProducts")}</p>`}
  <form class="cluster" @submit=${(e) => add(e, "product", (d) => d)}>${field("nameEn", tl("shNameEn"), { required: true })}${field("nameNl", tl("shNameNl"))}${field("brand", tl("shBrand"))}<button class="btn" type="submit">${tl("shAdd")}</button></form>`,
  { sub: tl("shProductsSub") });

const rest = () => tileView(tl("shOther"), html`
  <details><summary>${tl("shCategories")} (${S.categories.length})</summary><ul>${S.categories.map((c) => html`<li>${catName(c)} ${smallButton(tl("medEdit"), () => rename(c))}</li>`)}</ul></details>
  <details><summary>${tl("shLinks")} (${S.linkTotal ?? S.links.length})</summary>${S.linkTotal > S.links.length ? html`<p class="muted small">${tl("shShowing", { shown: S.links.length, total: S.linkTotal })}</p>` : nothing}${S.links.length ? html`<ul>${S.links.map((l) => html`<li>${l.from} · ${tl(`rel_${l.rel}`)} · ${l.to} ${smallButton(tl("medDelete"), () => remove("link/delete", l.id, l.from))}</li>`)}</ul>` : html`<p class="muted">${tl("shNoLinks")}</p>`}</details>
  <details><summary>${tl("shParams")} (${S.params.length})</summary><ul>${S.params.map((p) => html`<li>${p.key}: ${p.value} ${p.unit}</li>`)}</ul>
    <form class="cluster" @submit=${(e) => add(e, "param", (d) => d)}>${field("key", tl("shKey"), { required: true })}${field("value", tl("shValue"), { required: true })}${field("unit", tl("shUnit"))}<button class="btn" type="submit">${tl("shAdd")}</button></form></details>
  <div class="cluster">${smallButton(tl("shExport"), () => exportFile().catch((e) => toast(e.message, { tone: "bad" })))}
    <label class="btn btn--ghost btn--sm">${tl("shImport")}<input type="file" accept="application/json,.json" hidden @change=${importFile}></label></div>`,
  { sub: tl("shOtherSub", { profile: S.profile }) });

export const sharedSection = () => (S.error ? html`<p role="alert">${S.error}</p>` : html`${suggestions()}${parties()}${products()}${rest()}`);
