// The Health page: draws the list the server works out (run-out and order dates) and sends changes back.
import { html, draw, nothing } from "/shared/js/view.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { toast } from "/shared/js/feedback.mjs";
import { tileView } from "/shared/js/parts.mjs";
const HDR = { "Content-Type": "application/json", "x-health-app": "1" };
/** Calls this app's own server (relative paths, so no port is written here). */
async function call(method, path, body) {
  const lang = document.documentElement.lang.startsWith("nl") ? "nl" : "en";
  const r = await fetch(`api/${path}${path.includes("?") ? "&" : "?"}lang=${lang}`, { method, headers: HDR, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "HTTP " + r.status);
  return j;
}
import { t as tl, locale } from "./i18n.mjs";
import { loadShared, sharedSection } from "./shared.mjs";
import { initSearch, searchSection } from "./search.mjs";
import { initMeds, loadMeds, extraFields, readExtra, totalsSection, shoppingSection, recentSection, importSection, exportFile, priceInfo, photoBlock } from "./meds-view.mjs";

const app = /** @type {HTMLElement} */ (document.querySelector("#app"));
const S = { items: [], recent: [], demo: false, importable: false, docs: [], other: null, otherError: "", edit: null, error: "" };
const day = (d) => (d ? new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(d)) : "–");

const euro = (n) => new Intl.NumberFormat(locale(), { style: "currency", currency: "EUR" }).format(n);
/** One tap: a usual dose taken, one extra, or today skipped. */
async function logIntake(m, kind) {
  await send("meds/log", { id: m.id, kind, units: kind === "skipped" ? 0 : 1 });
  toast(tl("medLogged", { name: m.name }));
}
/** The state as a coloured badge. */
function stateBadge(state) {
  if (state === "out") return html`<span class="badge badge--bad">${tl("medOut")}</span>`;
  if (state === "order") return html`<span class="badge badge--warn">${tl("medOrder")}</span>`;
  if (state === "ok") return html`<span class="badge badge--good">${tl("medOk")}</span>`;
  return html`<span class="badge badge--muted">${state === "stopped" ? tl("medStopped") : tl("medUnknown")}</span>`;
}

async function load() {
  try {
    const list = await call("GET", "medicines");
    Object.assign(S, { items: list.items, recent: list.recent, demo: list.demo, importable: list.importable, error: "" });
    await loadMeds();
  } catch (e) { S.error = tl("medLoadFailed", { reason: e.message }); }
  render();
  // the example profile has its own made-up list and nothing of the other apps
  if (S.demo) return;
  try { S.docs = (await call("GET", "documents")).documents; } catch (e) { S.error = tl("medLoadFailed", { reason: e.message }); }
  // the other apps come after the page's own list: a slow or damaged one never holds it back
  try { S.other = await call("GET", "overview"); S.otherError = ""; }
  catch (e) { S.otherError = tl("ovLoadFailed", { reason: e.message }); }
  render();
  await loadShared(call, render);
}
async function send(path, body) {
  try { await call("POST", path, body); S.edit = null; await load(); }
  catch (e) { toast(tl("medFailed", { reason: e.message }), { tone: "bad" }); }
}
async function delivered(m) {
  const qty = await ask({ title: `${m.name} ${m.strength}`, input: { label: tl("medReceivedText"), value: "", type: "number" } });
  if (Number(qty) > 0) await send("medicines/received", { id: m.id, qty: Number(qty) });
}
async function remove(m) {
  if (await ask({ title: tl("medDeleteAsk", { name: m.name }) })) await send("medicines/delete", { id: m.id });
}
async function calendarFile() {
  const { ics } = await call("GET", "medicines/calendar");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  a.download = "health-order-dates.ics";
  a.click();
  URL.revokeObjectURL(a.href);
}
function submit(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  send("medicines", { ...S.edit, ...Object.fromEntries(f), ...readExtra(f), stopped: f.has("stopped"), estimate: f.has("estimate"), confirm: f.has("confirm") });
}

const field = (name, label, type = "text") => html`<label>${label}<input class="input" name=${name} type=${type} step=${type === "number" ? "any" : nothing} .value=${String(S.edit[name] ?? "")} ?required=${name === "name"}></label>`;
const form = () => html`<form class="ui-card ui-card--pad form" @submit=${submit}>
  ${field("name", tl("medName"))}${field("strength", tl("medStrength"))}${field("dose", tl("medDose"))}
  <label>${tl("medKind")}<select class="select" name="kind"><option value="medicine" ?selected=${S.edit.kind !== "supplement"}>${tl("medKindMedicine")}</option><option value="supplement" ?selected=${S.edit.kind === "supplement"}>${tl("medKindSupplement")}</option></select></label>
  ${field("perDay", tl("medPerDay"), "number")}${field("stock", tl("medStock"), "number")}${field("counted", tl("medCounted"), "date")}${field("until", tl("medUntil"), "date")}
  ${field("lead", tl("medLead"), "number")}${field("source", tl("medFrom"))}${field("link", tl("medLink"), "url")}${field("prescriber", tl("medPrescriber"))}
  ${extraFields(S.edit, field)}
  ${photoBlock(S.edit)}
  <label class="wide">${tl("medNote")}<textarea class="input" name="note" rows="2" .value=${S.edit.note ?? ""}></textarea></label>
  <label><input type="checkbox" name="stopped" .checked=${!!S.edit.stopped}> ${tl("medIsStopped")}</label>
  <label><input type="checkbox" name="estimate" .checked=${!!S.edit.estimate}> ${tl("medIsEstimate")}</label>
  <div class="wide sub"><button class="btn" type="submit">${tl("medSave")}</button><button class="btn btn--ghost" type="button" @click=${() => { S.edit = null; render(); }}>${tl("medCancel")}</button>
    ${S.edit.id ? html`<button class="btn btn--ghost" type="button" @click=${() => remove(S.edit)}>${tl("medDelete")}</button>` : nothing}</div>
</form>`;

const row = (m) => html`<tr>
  <td><strong>${m.name}</strong> ${m.strength} ${m.confirm ? html`<span class="badge badge--info">${tl("medConfirm")}</span>` : nothing}
    <div class="small">${[m.brand, m.dose, m.slot].filter(Boolean).join(" · ")}</div>${m.purpose ? html`<div class="small">${m.purpose}</div>` : nothing}
    ${m.note ? html`<div class="muted small">${m.note}</div>` : nothing}${m.assumptions?.map((a) => html`<div class="muted small">${tl("medAssumption")}: ${a}</div>`)}
    ${m.place ? html`<div class="muted small">${m.place}</div>` : nothing}</td>
  <td>${m.left == null ? tl("medNotCounted") : tl("medUnits", { n: m.left })}${m.pharmacyOut ? html`<div class="muted small">${tl("medPharmacy")}: ${day(m.pharmacyOut)}</div>` : nothing}</td>
  <td>${m.costDay == null ? html`<span class="muted small">${tl("medNoPrice")}</span>` : html`${tl("medPerDayCost", { cost: euro(m.costDay) })}<div class="muted small">${tl("medPerMonthCost", { cost: euro(m.costMonth) })}</div>${priceInfo(m.priceChecked, m.priceNote)}`}</td>
  <td>${m.link ? html`<a href=${m.link} target="_blank" rel="noopener noreferrer" title=${tl("medOrderLink")}>${m.source || tl("medOrderLink")}</a>` : m.source}${m.prescriber ? html`<div class="muted small">${m.prescriber}</div>` : nothing}</td>
  <td>${day(m.runOut)}<div class="muted small">${m.daysLeft != null && m.daysLeft >= 0 ? tl("medDaysLeft", { n: m.daysLeft }) : nothing} ${m.estimate ? `(${tl("medEstimate")})` : nothing}</div></td>
  <td>${day(m.orderBy)}<div>${stateBadge(m.state)}</div></td>
  <td class="r">${m.stopped ? nothing : html`<button class="btn btn--sm" type="button" @click=${() => logIntake(m, "took")}>${tl("medTook")}</button>
    <button class="btn btn--ghost btn--sm" type="button" @click=${() => logIntake(m, "extra")}>${tl("medExtra")}</button>
    <button class="btn btn--ghost btn--sm" type="button" @click=${() => logIntake(m, "skipped")}>${tl("medSkipped")}</button>
    <button class="btn btn--ghost btn--sm" type="button" @click=${() => delivered(m)}>${tl("medReceived")}</button>`}
    <button class="btn btn--ghost btn--sm" type="button" @click=${() => { S.edit = { ...m }; render(); scrollTo(0, 0); }}>${tl("medEdit")}</button></td>
</tr>`;

const table = (title, rows, sub) => (rows.length ? tileView(title, html`<div class="table-wrap"><table class="ui-table" data-steady="x">
  <thead><tr><th>${tl("medName")}</th><th>${tl("medReal")}</th><th>${tl("medCost")}</th><th>${tl("medFrom")}</th><th>${tl("medRunsOut")}</th><th>${tl("medOrderBy")}</th><th></th></tr></thead>
  <tbody>${rows.map(row)}</tbody></table></div>`, { sub }) : nothing);

/** Health documents per sender, read from the Documents app. */
function documentList() {
  if (!S.docs.length) return nothing;
  const senders = [...new Set(S.docs.map((d) => d.correspondent || tl("medOther")))].sort();
  return tileView(tl("medDocuments"), html`
    <p><a href="/documents/">${tl("medOpenDocuments")}</a></p>
    ${senders.map((who) => { const rows = S.docs.filter((d) => (d.correspondent || tl("medOther")) === who); return html`<details><summary>${who} (${rows.length})</summary><ul>${rows.map((d) => html`<li>${day(d.date)} · ${d.title}</li>`)}</ul></details>`; })}`, { sub: tl("medDocumentsSub") });
}

/** What the other Personal apps hold and what is coming up: counts and dates only, each with a link to its app. */
const APP_PATH = { health: "/health/" };
const appLink = (app) => html`<a href=${APP_PATH[app] ?? `/${app}/`}>${tl(`app_${app}`)}</a>`;
function otherApps() {
  const o = S.other;
  const body = S.otherError ? html`<p role="alert">${S.otherError}</p>` : !o ? html`<p role="status">${tl("ovLoading")}</p>` : html`
    <ul>${o.apps.map((a) => html`<li>${appLink(a.app)}: ${a.state === "unavailable" ? tl("ovUnavailable") : a.counts.length ? a.counts.map((c) => tl(`count_${c.key}`, { n: c.n })).join(", ") : tl("ovEmpty")}</li>`)}</ul>
    <h3>${tl("ovDue")}</h3>
    ${o.due.length ? html`<ul>${o.due.map((d) => html`<li>${day(d.date)}${d.date < o.today ? ` (${tl("ovLate")})` : ""} · ${tl(`due_${d.key}`)} · ${appLink(d.app)}</li>`)}</ul>` : html`<p>${tl("ovNothingDue")}</p>`}
    ${o.more ? html`<p class="muted small">${tl("ovMore", { n: o.more })}</p>` : nothing}`;
  return tileView(tl("ovTitle"), body, { sub: tl("ovSub") });
}

function render() {
  const due = S.items.filter((m) => m.state === "out" || m.state === "order");
  const used = (kind) => S.items.filter((m) => !m.stopped && m.kind === kind);
  draw(html`
    ${S.error ? html`<p role="alert">${S.error}</p>` : nothing}
    ${S.demo ? html`<p class="muted">${tl("medDemo")}</p>` : searchSection()}
    <div class="sub"><p role="status">${due.length ? tl("medOrderNow", { names: due.map((m) => `${m.name} ${m.strength}`.trim()).join(", ") }) : tl("medNothingDue")}</p>
      <button class="btn" type="button" @click=${() => { S.edit = { kind: "medicine", lead: 10 }; render(); }}>${tl("medAdd")}</button>
      <button class="btn btn--ghost" type="button" @click=${() => calendarFile().catch((e) => toast(e.message, { tone: "bad" }))}>${tl("medCalendar")}</button>
      <button class="btn btn--ghost" type="button" @click=${() => exportFile().catch((e) => toast(e.message, { tone: "bad" }))}>${tl("medExport")}</button></div>
    ${S.importable ? importSection() : nothing}
    ${S.edit ? form() : nothing}
    ${table(tl("medMedicines"), used("medicine"), tl("medMedicinesSub"))}
    ${table(tl("medSupplements"), used("supplement"), tl("medSupplementsSub"))}
    ${table(tl("medStoppedList"), S.items.filter((m) => m.stopped), tl("medStoppedSub"))}
    ${shoppingSection(S.items, S.docs)}
    ${totalsSection()}
    ${recentSection(S.recent)}
    ${S.demo ? nothing : html`${documentList()}${otherApps()}${sharedSection()}`}
  `, app);
}
initSearch(call, render);
initMeds(call, render, load);
load();
