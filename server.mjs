// Personal hub: the one record other personal apps read. First part: health (/health/ on the suite's port).
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chosenProfile, ownProfile, DEMO } from "../../shared/node/active-profile.mjs";
import { dataRoot } from "../../shared/node/instance.mjs";
import { shield } from "../../shared/node/guard.mjs";
import { guard, makeSend } from "../../shared/node/http.mjs";
import { serveAppFile } from "../../shared/node/asset-links.mjs";
import { createStore, healthDir, moveHealth } from "./lib/store.mjs";
import { demoMeds } from "./lib/meds.mjs";
import { userDataDir } from "../../shared/node/userdir.mjs";
import { createStore as createHomeStore } from "../../apps/home-inventory/lib/store.mjs";
import { createRoutes } from "./lib/routes.mjs";
import { createHubDb } from "./lib/hubdb.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)));
const SHARED = resolve(ROOT, "..", "..", "shared");
const fallbackSend = makeSend();

/** profile(): whose health record is shown; by default the suite's choice, else your own, else the example.
 *  Each profile has its own record. store: one record for every profile, for tests.
 *  @param {{ store?: ReturnType<typeof createStore>, hub?: ReturnType<typeof createHubDb>, profile?: () => string,
 *    hubDir?: string, home?: ReturnType<typeof createHomeStore> }} [o] */
export function createHandler({ store, hub = createHubDb(), profile = () => chosenProfile(dataRoot()) ?? ownProfile(dataRoot()) ?? DEMO,
  hubDir = userDataDir({ suite: "PersonalSuite", app: "hub" }), home = createHomeStore() } = {}) {
  const open = new Map();
  function routesFor(name) {
    let r = open.get(name);
    if (r) return r;
    const dir = healthDir(hubDir, name), demo = name === DEMO;
    if (!store && !demo && name === ownProfile(dataRoot())) moveHealth(hubDir, name);
    const record = store ?? createStore({ dir });
    if (!store && demo && !record.total()) for (const m of demoMeds(new Date().toLocaleDateString("sv-SE"))) record.save(m);
    r = createRoutes(record, demo ? { apps: [], demo } : { hub, intakeDir: join(dir, "intake"), photoDir: join(dir, "photos"), home: { store: home, profile: name } });
    open.set(name, r);
    return r;
  }
  return async function handler(req, res) {
    if (shield(req, res)) return;
    const send = req.suite?.send ?? fallbackSend;
    try {
      const blocked = guard(req, { port: req.socket.localPort, header: "x-health-app" });
      if (blocked) return send(req, res, 403, { error: blocked });
      const url = new URL(req.url, "http://x");
      let path; try { path = decodeURIComponent(url.pathname); } catch { return send(req, res, 400, { error: "Bad address" }); }
      if (path.includes("\0") || path.split("/").includes("..")) return send(req, res, 400, { error: "Bad address" });
      if (path.startsWith("/api/")) {
        const name = profile(), demo = name === DEMO;
        // the example profile sees only its own made-up list: never another app's data or the shared records
        if (demo && !/^\/api\/(medicines|meds)(\/|$)/.test(path)) return send(req, res, 403, { error: "Only the made-up medicine list is shown in the example profile." });
        if (await routesFor(name).dispatch(req, res, path, { send, url })) return;
        return send(req, res, 404, { error: "Not found" });
      }
      if (req.method !== "GET" && req.method !== "HEAD") return send(req, res, 405, "Method not allowed", "text/plain; charset=utf-8");
      let rel = path.replace(/^\/+/, "");
      if (!rel || rel.endsWith("/")) rel += "index.html";
      if (/^(lib|tests)\//.test(rel) || rel === "server.mjs") return send(req, res, 404, "Not found", "text/plain; charset=utf-8");
      return await serveAppFile(req, res, ROOT, rel, SHARED);
    } catch (e) {
      if (e?.code === "ENOENT") return send(req, res, 404, "Not found", "text/plain; charset=utf-8");
      req.suite?.log?.error?.(`${req.method} ${req.url} failed`, { src: "health", err: e });
      return send(req, res, e?.status || 500, { error: e?.status ? e.message : "Something went wrong on the server; it is in the log." });
    }
  };
}
let instance = null;
export const handler = (req, res) => (instance ??= createHandler())(req, res);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log("The Personal hub runs inside the Personal suite: start personal/tray/Start Personal.cmd, then open /health/");
  process.exit(1);
}
