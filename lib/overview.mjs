// One place to ask every Personal app: counts and due dates, never names, titles or amounts. Each app reads its own data through its
// own provider (lib/provider.mjs in that app); the hub only finds the profile's folder. Nothing is written anywhere.
import { join } from "node:path";
import { readdir } from "node:fs/promises";
import { PROFILE_RE } from "../../../shared/node/profile-store.mjs";
import { appData } from "../../../shared/node/instance.mjs";
import { userDataDir } from "../../../shared/node/userdir.mjs";
import { overview as planner, search as plannerSearch } from "../../../apps/planner/lib/provider.mjs";
import { overview as finance, parties as financeParties, search as financeSearch } from "../../../apps/finance/lib/provider.mjs";
import { overview as documents, parties as documentsParties, search as documentsSearch } from "../../../apps/documents/lib/provider.mjs";
import { overview as homeInventory, search as homeSearch } from "../../../apps/home-inventory/lib/provider.mjs";
import { search as bookkeepingSearch } from "../../../apps/bookkeeping/lib/provider.mjs";
import { overview as splitter } from "../../../apps/splitter/lib/provider.mjs";
import { overview as resume } from "../../../apps/resume/lib/provider.mjs";
import { overview as workshop } from "../../../apps/workshop/lib/provider.mjs";
import { overview as appInventory } from "../../../apps/app-inventory/server/provider.mjs";

/** The example profiles the apps ship: never shown as your own. */
const EXAMPLES = new Set(["jane-doe", "demo"]);
export const AGENDA_MAX = 200;

/** Every app with where its data is. `flat`: the provider takes the data folder and the profile name itself. */
export function defaultApps() {
  const own = (app) => userDataDir({ suite: "PersonalSuite", app });
  return [
    { app: "planner", read: planner, search: plannerSearch, dir: appData("planner") },
    { app: "finance", read: finance, parties: financeParties, search: financeSearch, dir: appData("finance") },
    { app: "documents", read: documents, parties: documentsParties, search: documentsSearch, dir: appData("documents") },
    { app: "home-inventory", read: homeInventory, search: homeSearch, dir: own("home-inventory") },
    { app: "bookkeeping", search: bookkeepingSearch, dir: appData("bookkeeping") },
    { app: "splitter", read: splitter, dir: own("splitter") },
    { app: "resume", read: resume, dir: own("resume") },
    { app: "workshop", read: workshop, dir: own("workshop") },
    { app: "app-inventory", read: appInventory, dir: process.env.APP_DATA || join(import.meta.dirname, "..", "..", "..", "apps", "app-inventory", "data"), flat: true },
  ];
}

/** "main" is the data folder itself; then every named profile, the examples left out. */
export async function folders(dir, profile) {
  if (profile) return [profile === "main" ? dir : join(dir, "profiles", profile)];
  const named = await readdir(join(dir, "profiles"), { withFileTypes: true }).catch((e) => { if (e.code === "ENOENT") return []; throw e; });
  return [dir, ...named.filter((d) => d.isDirectory() && PROFILE_RE.test(d.name) && !EXAMPLES.has(d.name)).map((d) => d.name).sort().map((n) => join(dir, "profiles", n))];
}

/**
 * What each app holds and what is coming up. An app that cannot be read is reported as "unavailable" and never hides the others.
 * @param {{ app: string, read?: Function, search?: Function, parties?: Function, dir: string, flat?: boolean }[]} apps
 * @param {{ today: string, profile?: string, health?: { date: string }[] }} o
 */
export async function overview(apps, { today, profile = "", health = [] }) {
  const out = [], due = health.map((h) => ({ date: h.date, key: "order", app: "health" }));
  for (const a of apps.filter((x) => x.read)) {
    try {
      let found = null;
      if (a.flat) found = await a.read(a.dir, today, profile);
      else for (const folder of await folders(a.dir, profile)) if ((found = await a.read(folder, today))) break;
      out.push({ app: a.app, state: found ? "ok" : "empty", counts: found?.counts ?? [] });
      for (const d of found?.due ?? []) if (/^\d{4}-\d{2}-\d{2}$/.test(d.date)) due.push({ date: d.date, key: d.key, app: a.app });
    } catch { out.push({ app: a.app, state: "unavailable", counts: [] }); }
  }
  due.sort((x, y) => x.date.localeCompare(y.date) || x.app.localeCompare(y.app));
  return { today, apps: out, due: due.slice(0, AGENDA_MAX), more: Math.max(0, due.length - AGENDA_MAX) };
}
