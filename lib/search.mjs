// One search over the Personal apps' own data: each app's provider (lib/provider.mjs) reads its own files, read only, and returns a
// few declared fields. The hub merges, pages and names the apps it cannot search. Nothing is stored or logged.
import { basename, dirname } from "node:path";
import { searchList, searchWords } from "../../../shared/js/text.mjs";
import { folders } from "./overview.mjs";

export const SEARCH_PAGE = 25, SEARCH_PAGES = 20;
const FIELDS = ["type", "id", "title", "sub", "date", "cents", "box"];

/** The hub's own organisations and products. */
function hubHits(hub, profile, words, limit) {
  const list = [
    ...hub.parties(profile).map((p) => ({ type: "organisation", id: String(p.id), title: p.name, date: "", hay: [p.name, p.note, ...p.aliases] })),
    ...hub.products(profile).map((p) => ({ type: "product", id: String(p.id), title: p.nameEn, sub: p.brand, date: "", hay: [p.nameEn, p.nameNl, p.brand] })),
  ];
  return searchList(list, words, limit);
}

/**
 * @param {{ app: string, search?: Function, dir: string }[]} apps
 * @param {{ q: string, page?: number, hub?: any, hubProfile?: string }} o every app profile of the owner is searched, the examples left out
 */
export async function search(apps, { q, page = 0, hub, hubProfile = "" }) {
  const words = searchWords(String(q ?? "").slice(0, 100)), at = Math.min(Math.max(Math.trunc(Number(page)) || 0, 0), SEARCH_PAGES - 1);
  const limit = (at + 1) * SEARCH_PAGE, hits = [], failed = [], notSearched = [];
  let total = 0;
  const take = (app, profile, found) => {
    total += found.total;
    for (const h of found.items) hits.push({ app, profile, ...Object.fromEntries(FIELDS.filter((k) => h[k] !== undefined).map((k) => [k, h[k]])) });
  };
  if (words.length) {
    for (const a of apps) {
      if (!a.search) { notSearched.push(a.app); continue; }
      try {
        for (const folder of await folders(a.dir, "")) take(a.app, basename(dirname(folder)) === "profiles" ? basename(folder) : "main", await a.search(folder, words, limit));
      } catch { failed.push(a.app); }
    }
    if (hub && hubProfile) try { take("health", hubProfile, hubHits(hub, hubProfile, words, limit)); } catch { failed.push("health"); }
  }
  hits.sort((x, y) => String(y.date).localeCompare(String(x.date)) || x.app.localeCompare(y.app) || String(x.title).localeCompare(String(y.title)));
  return { total, page: at, size: SEARCH_PAGE, items: hits.slice(at * SEARCH_PAGE, limit), reachable: Math.min(total, SEARCH_PAGES * SEARCH_PAGE), failed, notSearched };
}
