import test from "node:test";
import assert from "node:assert/strict";
import {
  axisTicks, buildOverview, decodeSnapshot, encodeSnapshot, mergeEntries, normalizeEntry, parseEntries, parseLitres,
} from "../logic.js";

let n = 0;
const beer = (y, m, d, h = 20, ml = 500) => ({ id: `b${n++}`, t: new Date(y, m - 1, d, h).getTime(), ml, sort: "" });
const NOW = new Date(2026, 11, 31, 21, 0);

test("7 Tage: zählt heute und sechs Tage davor, nicht mehr", () => {
  const o = buildOverview([beer(2026, 12, 31), beer(2026, 12, 31, 0), beer(2026, 12, 25, 0), beer(2026, 12, 24, 23)], "7", NOW);
  assert.equal(o.buckets.length, 7);
  assert.deepEqual(o.buckets.map((b) => b.count), [1, 0, 0, 0, 0, 0, 2]);
  assert.equal(o.count, 3);
  assert.equal(o.ml, 1500);
  assert.equal(o.freeDays, 5);
});

test("bierfreie Tage zählen erst ab dem ersten Eintrag", () => {
  const o = buildOverview([beer(2026, 12, 29)], "30", NOW);
  assert.equal(o.trackedDays, 3);
  assert.equal(o.freeDays, 2);
});

test("Vergleich nur, wenn der vorige Zeitraum ganz erfasst ist", () => {
  assert.equal(buildOverview([beer(2026, 12, 20), beer(2026, 12, 30)], "7", NOW).prevCount, null);
  assert.equal(buildOverview([beer(2026, 11, 1), beer(2026, 12, 20), beer(2026, 12, 30)], "7", NOW).prevCount, 1);
});

test("12 Monate: über den Jahreswechsel, Vergleich bis zum selben Tag im Vorjahr", () => {
  const now = new Date(2027, 0, 10, 12);
  const o = buildOverview([beer(2025, 2, 1, 1), beer(2026, 1, 10), beer(2026, 1, 11), beer(2026, 2, 1, 0), beer(2027, 1, 3)], "12", now);
  assert.equal(o.buckets.length, 12);
  assert.equal(o.buckets[0].start.getMonth(), 1);
  assert.equal(o.buckets[0].count, 1);
  assert.equal(o.buckets[11].count, 1);
  assert.equal(o.prevCount, 2);
});

test("Zeitumstellung verschiebt keine Tage", () => {
  const now = new Date(2026, 9, 27, 12); // Umstellung am 25.10.2026
  const o = buildOverview([beer(2026, 10, 24, 23), beer(2026, 10, 25, 0), beer(2026, 10, 25, 23), beer(2026, 10, 26, 0)], "7", now);
  assert.deepEqual(o.buckets.map((b) => b.count), [0, 0, 0, 1, 2, 1, 0]);
  assert.equal(o.trackedDays, 4);
});

test("ohne Einträge", () => {
  const o = buildOverview([], "30", NOW);
  assert.deepEqual([o.count, o.ml, o.trackedDays, o.freeDays, o.prevCount], [0, 0, 0, 0, null]);
});

test("Teilen-Link: hin und zurück, ohne Uhrzeiten und Sorten", () => {
  const list = [beer(2026, 12, 31), beer(2026, 12, 30, 20, 330), beer(2026, 12, 5), { ...beer(2026, 12, 5), sort: "Geheimes Pils" }];
  const code = encodeSnapshot(list, "Jörg 🍺", NOW);
  assert.match(code, /^[\w-]+$/);
  assert.ok(!Buffer.from(code, "base64url").toString().includes("Geheim"));
  const s = decodeSnapshot(code);
  assert.equal(s.name, "Jörg 🍺");
  assert.equal(s.date.getTime(), new Date(2026, 11, 31).getTime());
  assert.deepEqual([s.week.count, s.week.ml, s.month.count, s.month.ml], [2, 830, 4, 1830]);
  const o = buildOverview(list, "30", NOW);
  assert.deepEqual([s.month.trackedDays, s.month.freeDays], [o.trackedDays, o.freeDays]);
});

test("Teilen-Link: Unsinn wird abgewiesen", () => {
  const code = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const ok = { v: 1, n: "A", d: "2026-12-31", k: 3, b: [[0, 1, 500]] };
  assert.ok(decodeSnapshot(code(ok)));
  for (const bad of ["", "%%%", "abc", code(null), code({ ...ok, v: 2 }), code({ ...ok, d: "2026-02-31" }), code({ ...ok, k: 99 }),
    code({ ...ok, b: [[30, 1, 500]] }), code({ ...ok, b: [[0, "<b>", 500]] }), code({ ...ok, b: [1] })]) {
    assert.equal(decodeSnapshot(bad), null);
  }
});

test("Einträge prüfen und Sicherung zusammenführen", () => {
  assert.equal(normalizeEntry({ id: "x", t: 1, ml: 1 }), null);
  assert.equal(normalizeEntry({ id: "", t: 1, ml: 500 }), null);
  assert.equal(normalizeEntry({ id: "x", t: 1e20, ml: 500 }), null);
  const list = parseEntries('{"entries":[{"id":"a","t":1000,"ml":500},{"id":"b","t":"x","ml":500},null]}');
  assert.deepEqual(list, [{ id: "a", t: 1000, ml: 500, sort: "" }]);
  assert.throws(() => parseEntries('{"foo":1}'));
  const merged = mergeEntries([{ id: "a", ml: 330 }], [{ id: "a", ml: 500 }, { id: "c", ml: 500 }]);
  assert.deepEqual(merged.map((e) => [e.id, e.ml]).sort(), [["a", 330], ["c", 500]]);
});

test("Literangaben", () => {
  assert.deepEqual(["0,5", "0.33", "1", " 0,2 l", ",4"].map(parseLitres), [500, 330, 1000, 200, 400]);
  assert.deepEqual(["", "abc", "0", "50", "-1", "1,2,3", "."].map(parseLitres), Array(7).fill(null));
});

test("Achsenschritte sind ganzzahlig und decken das Maximum ab", () => {
  assert.deepEqual(axisTicks(0), [0, 1, 2]);
  assert.deepEqual(axisTicks(4), [0, 1, 2, 3, 4]);
  assert.deepEqual(axisTicks(5), [0, 2, 4, 6]);
  for (let m = 0; m < 1500; m++) {
    const t = axisTicks(m);
    assert.ok(t.length <= 6 && t.at(-1) >= m && t.every(Number.isInteger), `max ${m}: ${t}`);
  }
});
