import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { overview } from "../lib/overview.mjs";
import { overview as planner } from "../../../apps/planner/lib/provider.mjs";
import { overview as finance, nextDate } from "../../../apps/finance/lib/provider.mjs";
import { overview as documents } from "../../../apps/documents/lib/provider.mjs";

const all = (dir) => readdirSync(dir, { recursive: true }).sort().join();

test("counts and dates only; the example profile is skipped; a damaged app does not hide the others; nothing is written", async () => {
  const dir = mkdtempSync(join(tmpdir(), "overview-"));
  for (const [name, title] of [["jane-doe", "Example"], ["sam", "Secret title"]]) {
    mkdirSync(join(dir, "p", "profiles", name), { recursive: true });
    writeFileSync(join(dir, "p", "profiles", name, "tasks.json"), JSON.stringify({ tasks: [{ title, due: "2030-02-01" }, { title, done_at: "x", due: "2030-01-01" }] }));
  }
  mkdirSync(join(dir, "broken"));
  writeFileSync(join(dir, "broken", "tasks.json"), "{not json");
  const apps = [{ app: "planner", read: planner, dir: join(dir, "p") }, { app: "broken", read: planner, dir: join(dir, "broken") },
    { app: "finance", read: finance, dir: join(dir, "none") }, { app: "documents", read: documents, dir: join(dir, "none") }];
  const before = all(join(dir, "p")), text = readFileSync(join(dir, "p", "profiles", "sam", "tasks.json"), "utf8");
  const out = await overview(apps, { today: "2030-01-01", health: [{ date: "2030-01-15" }] });
  assert.deepEqual(out.apps.map((a) => [a.app, a.state]), [["planner", "ok"], ["broken", "unavailable"], ["finance", "empty"], ["documents", "empty"]]);
  assert.deepEqual(out.due, [{ date: "2030-01-15", key: "order", app: "health" }, { date: "2030-02-01", key: "task", app: "planner" }]);
  assert.ok(!JSON.stringify(out).includes("Secret"));
  assert.equal(all(join(dir, "p")), before);
  assert.equal(readFileSync(join(dir, "p", "profiles", "sam", "tasks.json"), "utf8"), text);
  rmSync(dir, { recursive: true, force: true });
});

test("when a quarterly, yearly or one-off cost comes round again", () => {
  assert.equal(nextDate("2030-05-05", "once", "2030-01-01"), "2030-05-05");
  assert.equal(nextDate("2029-05-05", "once", "2030-01-01"), "");
  assert.equal(nextDate("2029-11-30", "quarter", "2030-01-01"), "2030-02-28");
  assert.equal(nextDate("2024-02-29", "year", "2025-01-01"), "2025-02-28");
});
