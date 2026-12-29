// The search box of the hub page: one question to every Personal app. The words go in the request body, never in an address.
import { html, nothing } from "/shared/js/view.mjs";
import { tileView } from "/shared/js/parts.mjs";
import { t as tl, locale } from "./i18n.mjs";

const S = { q: "", out: null, busy: false, error: "" };
let call, redraw = () => {};
let asked = 0;

/** @param {(method: string, path: string, body?: unknown) => Promise<any>} api @param {() => void} render */
export function initSearch(api, render) { call = api; redraw = render; }

async function run(page) {
  const mine = ++asked;
  S.busy = true; S.error = ""; redraw();
  try { const out = await call("POST", "hub/search", { q: S.q, page }); if (mine === asked) S.out = out; }
  catch (e) { if (mine === asked) S.error = tl("seFailed", { reason: e.message }); }
  if (mine === asked) S.busy = false;
  redraw();
}

const money = (c) => (c === undefined ? "" : new Intl.NumberFormat(locale(), { style: "currency", currency: "EUR" }).format(c / 100));
const day = (d) => (d ? new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(d)) : "");
function address(h) {
  if (h.app === "health") return "/health/";
  const u = new URLSearchParams({ profile: h.profile });
  if (h.box) u.set("box", h.box);
  return `/${h.app}/${h.app === "planner" && h.type === "toBuy" ? "tobuy.html" : ""}?${u}`;
}
const names = (list) => list.map((a) => tl(`app_${a}`)).join(", ");

function results() {
  const o = S.out;
  if (!o) return nothing;
  const last = Math.max(Math.ceil(o.reachable / o.size) - 1, 0);
  return html`<p role="status">${o.total ? tl("seFound", { shown: o.items.length, total: o.total }) : tl("seNothing")}</p>
    ${o.items.length ? html`<ul>${o.items.map((h) => html`<li><a href=${address(h)}>${tl(`app_${h.app}`)}</a> · ${tl(`seType_${h.type}`)} · ${h.title}${h.sub ? ` · ${h.sub}` : ""}
      <span class="muted small">${[day(h.date), money(h.cents), h.profile === "main" ? "" : h.profile].filter(Boolean).join(" · ")}</span></li>`)}</ul>` : nothing}
    ${last ? html`<div class="cluster"><button type="button" class="btn btn--ghost btn--sm" ?disabled=${S.busy || !o.page} @click=${() => run(o.page - 1)}>${tl("sePrevious")}</button>
      <span class="small muted">${tl("sePage", { page: o.page + 1, pages: last + 1 })}</span>
      <button type="button" class="btn btn--ghost btn--sm" ?disabled=${S.busy || o.page >= last} @click=${() => run(o.page + 1)}>${tl("seNext")}</button></div>` : nothing}
    ${o.total > o.reachable ? html`<p class="muted small">${tl("seNarrow", { n: o.reachable })}</p>` : nothing}
    ${o.failed.length ? html`<p class="muted small" role="alert">${tl("seUnread", { apps: names(o.failed) })}</p>` : nothing}
    ${o.notSearched.length ? html`<p class="muted small">${tl("seNotSearched", { apps: names(o.notSearched) })}</p>` : nothing}`;
}

export const searchSection = () => tileView(tl("seTitle"), html`
  <form class="cluster" @submit=${(e) => { e.preventDefault(); S.q = new FormData(e.target).get("q").toString(); run(0); }}>
    <input class="input grow" type="search" name="q" maxlength="100" required aria-label=${tl("seTitle")} placeholder=${tl("seHint")}>
    <button class="btn" type="submit" ?disabled=${S.busy}>${tl("seGo")}</button></form>
  ${S.busy ? html`<div role="status"><span class="small muted">${tl("seBusy")}</span><div class="meter meter--indeterminate"><div class="meter__fill"></div></div></div>` : nothing}
  ${S.error ? html`<p role="alert">${S.error}</p>` : results()}`, { sub: tl("seSub") });
