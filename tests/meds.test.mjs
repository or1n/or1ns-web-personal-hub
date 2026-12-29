import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanMed, dated, listMeds, received, calendar, runsOut } from "../lib/meds.mjs";

const base = cleanMed({ name: "Example", perDay: 2, stock: 60, counted: "2026-01-01", lead: 10 });

test("run-out and order day follow from stock and daily use", () => {
  assert.equal(runsOut(base), "2026-01-31");
  const m = dated(base, "2026-01-10");
  assert.deepEqual([m.orderBy, m.daysLeft, m.state], ["2026-01-21", 21, "ok"]);
  assert.equal(dated(base, "2026-01-21").state, "order");
  assert.equal(dated(base, "2026-02-01").state, "out");
});

test("the pharmacy's own date wins; stopped and unknown sort last", () => {
  assert.equal(runsOut({ ...base, until: "2026-03-01" }), "2026-03-01");
  const rows = listMeds([cleanMed({ name: "Stopped", stopped: true }), cleanMed({ name: "Unknown" }), base], "2026-01-02");
  assert.deepEqual(rows.map((r) => r.state), ["ok", "unknown", "stopped"]);
});

test("a delivery adds to what is left and drops the old pharmacy date", () => {
  const m = received({ ...base, until: "2026-01-11" }, 40, "2026-01-01");
  assert.deepEqual([m.stock, m.counted, m.until], [60, "2026-01-01", ""]);
});

test("bad input is refused or emptied", () => {
  assert.ok(cleanMed({ name: " " }).error);
  const m = cleanMed({ name: "x", link: "javascript:alert(1)", perDay: -1, until: "soon", id: "../x" });
  assert.deepEqual([m.link, m.perDay, m.until], ["", 0, ""]);
  assert.match(m.id, /^[0-9a-f]{12}$/);
});

test("the calendar has one entry per dated item and escapes commas", () => {
  const ics = calendar([base, cleanMed({ name: "Unknown" })], "2026-01-02", (m) => `Order: ${m.name}, now`);
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 1);
  assert.ok(ics.includes("SUMMARY:Order: Example\\, now"));
  assert.ok(ics.includes("DTSTART;VALUE=DATE:20260121"));
});
