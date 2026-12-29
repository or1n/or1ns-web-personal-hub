import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHubDb, normName } from "../lib/hubdb.mjs";
import { parties as documentsParties } from "../../../apps/documents/lib/provider.mjs";

const make = () => createHubDb({ dir: mkdtempSync(join(tmpdir(), "hubdb-")) });

test("one organisation per name, whatever the spelling; categories are seeded and keys stay", () => {
  const hub = make();
  const { id } = hub.saveParty("sam", { name: "Example Shop", kind: "shop", url: "javascript:x" });
  assert.equal(hub.saveParty("sam", { name: "example  shop!" }).status, 409);
  assert.ok(hub.addAlias("sam", id, "EX SHOP 12").ok);
  assert.equal(hub.parties("sam")[0].url, "");
  assert.deepEqual(hub.parties("sam")[0].aliases, ["EX SHOP 12"]);
  assert.equal(normName("Éx-Shop"), "ex shop");
  assert.ok(hub.renameCategory("sam", { key: "groceries", nameNl: "Eten", nameEn: "Food" }).ok);
  assert.equal(hub.categories("sam").find((c) => c.key === "groceries").nameEn, "Food");
  assert.throws(() => hub.parties("../x"), /profile/);
  hub.close();
});

test("prices are history; links need two records; export and import add only what is missing", () => {
  const hub = make();
  const { id } = hub.saveProduct("sam", { nameEn: "Coffee", kind: "food" });
  hub.addOffer("sam", { product: id, shop: "Example Shop", cents: 500, seenAt: "2026-01-01" });
  hub.addOffer("sam", { product: id, shop: "Example Shop", cents: 450, seenAt: "2026-02-01" });
  assert.equal(hub.offers("sam", id).length, 2);
  assert.equal(hub.products("sam")[0].cents, 450);
  assert.ok(hub.addLink("sam", { from: "documents:doc:1", rel: "proof_of", to: "finance:tx:2" }).ok);
  assert.ok(hub.addLink("sam", { from: "documents:doc:1", rel: "nope", to: "finance:tx:2" }).error);
  assert.equal(hub.links("sam", "finance:tx:2").length, 1);
  const data = JSON.parse(JSON.stringify(hub.exportAll("sam")));
  assert.deepEqual(hub.importAll("sam", data).counts, { parties: 0, products: 0, params: 0, links: 0 });
  assert.deepEqual(hub.importAll("kim", data).counts, { parties: 1, products: 1, params: 0, links: 1 });
  assert.equal(hub.products("kim").length, 0, "a dry run writes nothing");
  hub.importAll("kim", data, true);
  assert.equal(hub.offers("kim", hub.products("kim")[0].id).length, 2);
  hub.close();
});

test("suggested names come from the apps, read only; a yes or a no is remembered", async () => {
  const hub = make(), folder = mkdtempSync(join(tmpdir(), "docs-"));
  mkdirSync(folder, { recursive: true });
  const db = new DatabaseSync(join(folder, "documents.db"));
  db.exec("CREATE TABLE doc(correspondent TEXT, trashed INTEGER); INSERT INTO doc VALUES('Example Bank',0),('Example Bank',0),('Gone',1),('',0)");
  db.close();
  const found = [{ app: "documents", names: await documentsParties(folder) }, { app: "finance", names: [{ name: "EXAMPLE BANK", n: 3 }, { name: "Corner Shop", n: 1 }] }];
  assert.deepEqual(hub.suggestions("sam", found).map((s) => [s.name, s.n, s.apps.length]), [["Example Bank", 5, 2], ["Corner Shop", 1, 1]]);
  assert.equal(hub.parties("sam").length, 0, "nothing is stored by asking");
  hub.saveParty("sam", { name: "Example Bank", kind: "bank" });
  hub.refuse("sam", "Corner Shop");
  assert.deepEqual(hub.suggestions("sam", found), []);
  hub.close();
});
