import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { cleanMed, dated, left } from "../lib/meds.mjs";
import { totals } from "../lib/totals.mjs";
import { paidPacks, packsReceived, unitPrice, shoppingList } from "../lib/shop.mjs";
import { plan, findings } from "../lib/intake.mjs";
import { addPlaces } from "../lib/places.mjs";
import { createStore, moveHealth } from "../lib/store.mjs";
import { createHandler } from "../server.mjs";

const item = cleanMed({ name: "Example", perDay: 0.5, planPerDay: 1, stock: 100, counted: "2026-01-01", lead: 10 });

test("real stock follows the log, else the average use; planning uses the planned rate", () => {
  assert.equal(left(item, "2026-01-11"), 95);
  const log = [{ day: "2026-01-02", units: 2, kind: "took" }, { day: "2026-01-03", units: 0, kind: "skipped" }, { day: "2026-01-04", units: 1, kind: "extra" }, { day: "2026-01-11", units: 1, kind: "took" }];
  assert.equal(left(item, "2026-01-11", log), 100 - (8 * 0.5 + 2 + 1 + 1));
  const m = dated(item, "2026-01-11", { reserve: 30 });
  assert.deepEqual([m.runOut, m.orderBy, m.state], ["2026-04-16", "2026-03-07", "ok"]);
});

test("a pharmacy item also keeps the pharmacy's own date", () => {
  const m = dated(cleanMed({ ...item, supply: "pharmacy", pharmacyUntil: "2026-02-01" }), "2026-01-25", { reserve: 30 });
  assert.deepEqual([m.orderBy, m.pharmacyOut, m.state], ["2026-01-22", "2026-02-01", "order"]);
});

test("ingredients add up across items and are compared with the published level", () => {
  const a = cleanMed({ name: "A", perDay: 1, ingredients: [{ name: "Zink", amount: 25, unit: "mg" }, { name: "vitamin D3", amount: 4000, unit: "IU" }] });
  const b = cleanMed({ name: "B", perDay: 1, ingredients: [{ name: "zinc", amount: 5, unit: "mg" }] });
  const t = totals([a, b, cleanMed({ name: "C", perDay: 1 })]);
  const zinc = t.rows.find((r) => r.name === "zinc");
  assert.deepEqual([zinc.planned, zinc.state, zinc.overlap], [30, "over", true]);
  assert.equal(t.rows.find((r) => r.name === "vitamin d").planned, 100);
  assert.deepEqual(t.missing, ["C"]);
});

test("deals, unit prices and the cheapest split with shipping", () => {
  assert.deepEqual([paidPacks(3, "2+1"), paidPacks(2, "1+1"), packsReceived(1, "1+1")], [2, 1, 2]);
  assert.equal(unitPrice({ price: 10, deal: "1+1" }, 100), 0.05);
  const m = { ...cleanMed({ name: "A", perDay: 1, unitsPerPack: 100, offers: [{ shop: "One", price: 10, deal: "1+1", shipping: 5, freeFrom: 20 }, { shop: "Two", price: 9, shipping: 0 }] }), left: 10, state: "ok" };
  const list = shoppingList([m], { days: 100, reserve: 30 });
  assert.deepEqual([list.split[0].shop, list.split[0].total, list.items[0].units], ["One", 15, 130]);
  assert.equal(list.perShop.find((s) => s.shop === "Two").total, 18);
});

test("the intake is previewed and applied once; what it does not name is kept and marked", () => {
  const current = [cleanMed({ name: "Pill", strength: "5 mg", perDay: 1, stock: 60, counted: "2026-01-01", until: "2026-03-01" }), cleanMed({ name: "Other" })];
  const files = { intake: { counted: "2026-02-01", rules: { steelContainerApplies: "box", steelContainerDaysFilled: 10 }, items: [
    { name: "Pill", strength: "5 mg", perDay: 0.5, planPerDay: 1, looseUnits: 20, source: "Pharmacy", slot: "noon", kind: "medicine" },
    { name: "Capsule", strength: "1 mg", perDay: 1, fullPacks: 2, unitsPerPack: 30, source: "self", slot: "box", kind: "supplement" }] } };
  const first = plan(current, files);
  assert.deepEqual([first.add, first.change, first.confirm], [["Capsule"], ["Pill"], ["Other"]]);
  const [pill, capsule, other] = first.save;
  assert.deepEqual([pill.stock, pill.pharmacyStock, pill.pharmacyUntil, capsule.stock, other.confirm], [20, 60, "2026-03-01", 70, true]);
  const again = plan(first.save, files);
  assert.deepEqual([again.add, again.change, again.save.length], [[], [], 0]);
  assert.ok(plan([], { intake: null }).error);
  assert.equal(findings({ research: [{ interactions: [{ a: "x", b: "y", text: "no source" }, { what: "x and y", sources: ["https://example.org/"] }] }] }).interactions.length, 1);
  const shopped = plan([], { intake: files.intake, research: [{ items: [{ name: "Capsule", forWhat: "sleep", sources: ["https://example.org/"], url: "https://shop.example/x", priceEUR: 5, unitsPerPack: 30, offers: "label unclear" }] }] });
  assert.deepEqual([shopped.save[1].purpose, shopped.save[1].offers[0].price, shopped.save[1].offers[0].deal], ["sleep", 5, ""]);
});

test("places are added once", () => {
  const data = { nodes: [], items: [] };
  const places = [{ path: [{ name: "Bathroom", kind: "room" }, { name: "Cabinet", kind: "furniture" }], things: [{ name: "Capsule", qty: 2 }] }];
  assert.deepEqual(addPlaces(data, places), { places: 2, things: 1 });
  assert.deepEqual(addPlaces(data, places), { places: 0, things: 0 });
});

test("the old record is backed up and copied to the owner's profile once", () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-move-"));
  const old = createStore({ dir, documents: join(dir, "none") });
  old.save(cleanMed({ name: "Kept", perDay: 1 }));
  old.close();
  assert.equal(moveHealth(dir, "someone", "2026-01-01"), "copied");
  assert.equal(moveHealth(dir, "someone", "2026-01-01"), "kept");
  for (const f of ["health.db", "backups/health-before-profiles-2026-01-01.db", "profiles/someone/health.db"]) assert.ok(existsSync(join(dir, f)), f);
  const moved = createStore({ dir: join(dir, "profiles", "someone"), documents: join(dir, "none") });
  assert.equal(moved.items()[0].name, "Kept");
  moved.close();
  rmSync(dir, { recursive: true, force: true });
});

test("a photo is stored with its item, served back, and only real pictures are taken", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "hub-photo-"));
  const store = createStore({ dir, documents: join(dir, "none") });
  const m = cleanMed({ name: "Pill", perDay: 1 });
  store.save(m);
  const server = createServer(createHandler({ store, hubDir: dir, profile: () => "tester", hub: /** @type {any} */ ({}), home: /** @type {any} */ ({}) }));
  await new Promise((r) => server.listen(0, () => r(undefined)));
  t.after(() => { server.close(); store.close(); });
  const origin = `http://localhost:${/** @type {any} */ (server.address()).port}`;
  const post = (data) => fetch(`${origin}/api/meds/photos`, { method: "POST", headers: { "Content-Type": "application/json", "x-health-app": "1", origin }, body: JSON.stringify({ id: m.id, data }) });
  assert.equal((await post(Buffer.from("not a picture at all").toString("base64"))).status, 400);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
  const { photo } = await (await post(png.toString("base64"))).json();
  assert.deepEqual(store.items()[0].photos, [photo]);
  const back = await fetch(`${origin}/api/meds/photos/${photo}`);
  assert.equal(back.headers.get("content-type"), "image/png");
});

test("the example profile gets its own made-up list and nothing else", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "hub-demo-"));
  const server = createServer(createHandler({ hubDir: dir, profile: () => "jane-doe", hub: /** @type {any} */ ({}), home: /** @type {any} */ ({}) }));
  await new Promise((r) => server.listen(0, () => r(undefined)));
  t.after(() => server.close());
  const base = `http://localhost:${/** @type {any} */ (server.address()).port}/api`;
  const list = await (await fetch(`${base}/medicines`)).json();
  assert.ok(list.items.length >= 2 && list.items.every((m) => /^(Example|Vitamin D)/.test(m.name)));
  for (const path of ["documents", "overview", "hub/parties"]) assert.equal((await fetch(`${base}/${path}`)).status, 403, path);
});
