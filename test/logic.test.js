import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import {
  axisTicks, buildOverview, decodeSnapshot, encodeSnapshot, entriesFromMonths, KINDS, memberStats, mergeEntries, monthPatches,
  normalizeEntry, normalizeMember, parseAmount, parseEntries, rankMembers, readInvite, sumEntries,
} from "../logic.js";

let n = 0;
const drink = (kind, y, m, d, h = 20, ml = 500) => ({ id: `b${n++}`, t: new Date(y, m - 1, d, h).getTime(), kind, ml, sort: "" });
const beer = (...args) => drink("bier", ...args);
const counts = (o) => o.parts.map((p) => p.count);
const NOW = new Date(2026, 11, 31, 21, 0);

test("7 Tage: zählt heute und sechs Tage davor, nicht mehr", () => {
  const o = buildOverview([beer(2026, 12, 31), beer(2026, 12, 31, 0), beer(2026, 12, 25, 0), beer(2026, 12, 24, 23)], "7", NOW);
  assert.equal(o.buckets.length, 7);
  assert.deepEqual(o.buckets.map((b) => b.count), [1, 0, 0, 0, 0, 0, 2]);
  assert.equal(o.count, 3);
  assert.equal(o.ml, 1500);
  assert.equal(o.freeDays, 5);
});

test("Arten werden getrennt und zusammen gezählt", () => {
  const list = [beer(2026, 12, 31), drink("wein", 2026, 12, 31, 20, 200), drink("schnaps", 2026, 12, 30, 20, 20), drink("mix", 2026, 12, 1, 20, 300)];
  const o = buildOverview(list, "7", NOW);
  assert.deepEqual([o.count, o.ml, counts(o)], [3, 720, [1, 1, 0, 1]]);
  assert.deepEqual(counts(o.buckets.at(-1)), [1, 1, 0, 0]);
  assert.equal(o.freeDays, 5);
  assert.deepEqual([sumEntries(list).count, counts(sumEntries(list))], [4, [1, 1, 1, 1]]);
  assert.deepEqual(counts(sumEntries([])), [0, 0, 0, 0]);
});

test("Tage ohne Alkohol zählen erst ab dem ersten Eintrag", () => {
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
  const o = buildOverview([...list, drink("wein", 2026, 12, 31, 20, 200)], "30", NOW);
  const mixed = decodeSnapshot(encodeSnapshot([...list, drink("wein", 2026, 12, 31, 20, 200)], "", NOW));
  assert.deepEqual(mixed.month.parts, o.parts);
  assert.deepEqual([counts(mixed.week), mixed.week.ml], [[2, 1, 0, 0], 1030]);
  assert.deepEqual([s.month.trackedDays, s.month.freeDays], [o.trackedDays, o.freeDays]);
});

test("Teilen-Link: Unsinn wird abgewiesen", () => {
  const code = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const ok = { v: 2, n: "A", d: "2026-12-31", k: 3, b: [[0, 1, 2, 400]] };
  assert.deepEqual(counts(decodeSnapshot(code(ok)).week), [0, 2, 0, 0]);
  for (const bad of ["", "%%%", "abc", code(null), code({ ...ok, v: 3 }), code({ ...ok, b: [[0, KINDS.length, 1, 500]] }), code({ ...ok, d: "2026-02-31" }), code({ ...ok, k: 99 }),
    code({ ...ok, b: [[30, 0, 1, 500]] }), code({ ...ok, b: [[0, 0, "<b>", 500]] }), code({ ...ok, b: [1] })]) {
    assert.equal(decodeSnapshot(bad), null);
  }
});

test("Alte Daten aus der reinen Bier-Fassung bleiben gültig", () => {
  assert.deepEqual(normalizeEntry({ id: "x", t: 1000, ml: 330, sort: "Pils" }), { id: "x", t: 1000, kind: "bier", ml: 330, sort: "Pils" });
  const old = Buffer.from(JSON.stringify({ v: 1, n: "Pia", d: "2026-12-31", k: 30, b: [[0, 3, 1330], [9, 1, 500]] })).toString("base64url");
  const s = decodeSnapshot(old);
  assert.deepEqual([counts(s.week), counts(s.month), s.month.ml], [[3, 0, 0, 0], [4, 0, 0, 0], 1830]);
});

test("Einträge prüfen und Sicherung zusammenführen", () => {
  assert.equal(normalizeEntry({ id: "x", t: 1, ml: 1 }), null);
  assert.equal(normalizeEntry({ id: "", t: 1, ml: 500 }), null);
  assert.equal(normalizeEntry({ id: "x", t: 1e20, ml: 500 }), null);
  assert.equal(normalizeEntry({ id: "x", t: 1, ml: 500, kind: "tee" }), null);
  const list = parseEntries('{"entries":[{"id":"a","t":1000,"ml":500},{"id":"b","t":"x","ml":500},null]}');
  assert.deepEqual(list, [{ id: "a", t: 1000, kind: "bier", ml: 500, sort: "" }]);
  assert.throws(() => parseEntries('{"foo":1}'));
  const merged = mergeEntries([{ id: "a", ml: 330 }], [{ id: "a", ml: 500 }, { id: "c", ml: 500 }]);
  assert.deepEqual(merged.map((e) => [e.id, e.ml]).sort(), [["a", 330], ["c", 500]]);
});

test("Mengenangaben mit und ohne Einheit", () => {
  const l = (s) => parseAmount(s, "l");
  assert.deepEqual(["0,5", "0.33", "1", "1,", " 0,2 l", ",4", "4 cl", "250ML"].map(l), [500, 330, 1000, 1000, 200, 400, 40, 250]);
  assert.deepEqual(["", "abc", "0", "50", "-1", "1,2,3", ".", "0,002"].map(l), Array(8).fill(null));
  assert.deepEqual(["2", "4 cl", "0,04 l", "0,04"].map((s) => parseAmount(s, "cl")), [20, 40, 40, null]);
});

test("Übliche Größen passen zu den Grenzen", () => {
  for (const k of KINDS) for (const ml of [...k.sizes, k.usual]) assert.ok(normalizeEntry({ id: "x", t: 1, ml, kind: k.id }), `${k.id} ${ml}`);
});

test("Alle Dateien verweisen auf dieselbe Version", () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const files = readdirSync(new URL("..", import.meta.url)).filter((f) => /\.(html|js)$/.test(f));
  for (const f of files) assert.doesNotMatch(read(f), /(?:from |import\()"\.\/[^"?]+"/, `${f}: Import ohne ?v=`);
  const found = files.flatMap((f) => [...read(f).matchAll(/(?:\?v=|VERSION = )(\d+)/g)].map((m) => m[1]));
  assert.ok(found.length >= 5);
  assert.equal(new Set(found).size, 1, `Versionen: ${found}`);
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

// ---------- Konto und Rangliste ----------

/** Spielt Änderungen so ein, wie es die Datenbank tut. */
function applyPatches(months, patches) {
  for (const [month, changes] of Object.entries(patches)) {
    months[month] ??= { entries: {} };
    for (const [id, value] of Object.entries(changes)) {
      if (value) months[month].entries[id] = value;
      else delete months[month].entries[id];
    }
  }
  return months;
}
const byId = (list) => [...list].sort((a, b) => a.id.localeCompare(b.id));

test("Ablage nach Monaten: anlegen, ändern, verschieben, löschen", () => {
  const a = beer(2026, 12, 10);
  const b = drink("wein", 2026, 11, 10, 20, 200);
  const c = { ...beer(2026, 12, 11), sort: "Pils" };
  const months = applyPatches({}, monthPatches([], [a, b, c]));
  assert.deepEqual(Object.keys(months).sort(), ["2026-11", "2026-12"]);
  assert.deepEqual(byId(entriesFromMonths(Object.values(months))), byId([a, b, c]));

  const moved = { ...a, t: b.t + 1000 };
  const patches = monthPatches([a, b, c], [moved, b]);
  assert.deepEqual(patches, { "2026-12": { [a.id]: null, [c.id]: null }, "2026-11": { [a.id]: { t: moved.t, kind: "bier", ml: 500, sort: "" } } });
  assert.deepEqual(byId(entriesFromMonths(Object.values(applyPatches(months, patches)))), byId([moved, b]));
  assert.deepEqual(monthPatches([a, b], [b, { ...a }]), {});
});

test("Ablage: Unbrauchbares aus der Datenbank wird übersprungen", () => {
  assert.deepEqual(entriesFromMonths([undefined, {}, { entries: { x: { t: "?" }, y: { t: 1000, kind: "bier", ml: 500 } } }]),
    [{ id: "y", t: 1000, kind: "bier", ml: 500, sort: "" }]);
});

test("Mitgliederdaten enthalten nur Tagessummen der letzten 30 Tage", () => {
  const list = [beer(2026, 12, 31), { ...beer(2026, 12, 31), sort: "Geheim" }, drink("schnaps", 2026, 12, 2), beer(2026, 12, 1), beer(2026, 6, 1)];
  const s = memberStats(list, NOW);
  assert.deepEqual(s, { days: { "2026-12-31": [2, 0, 0, 0], "2026-12-02": [0, 0, 0, 1] }, since: "2026-06-01", updated: "2026-12-31" });
  assert.deepEqual(memberStats([], NOW), { days: {}, since: "2026-12-31", updated: "2026-12-31" });
});

test("Rangliste: Reihenfolge, Gleichstand, Zeitraum", () => {
  const m = (uid, name, days, since = "2026-01-01", updated = "2026-12-31") => ({ uid, name, days, since, updated });
  const members = [
    m("a", "Anna", { "2026-12-31": [1, 1, 0, 0], "2026-12-10": [9, 0, 0, 0] }),
    m("b", "Ben", { "2026-12-30": [3, 0, 0, 0] }),
    m("c", "Cem", { "2026-12-25": [0, 0, 2, 0] }),
    m("d", "Dora", {}, "2026-12-30"),
    m("e", "Emil", {}, "2026-01-01", "2026-12-27"),
  ];
  const short = (rows) => rows.map((r) => [r.rank, r.uid, r.value]);
  assert.deepEqual(short(rankMembers(members, 7, "drinks", NOW)), [[1, "b", 3], [2, "a", 2], [2, "c", 2], [4, "d", 0], [4, "e", 0]]);
  assert.deepEqual(short(rankMembers(members, 30, "drinks", NOW))[0], [1, "a", 11]);
  // Dora ist erst seit gestern dabei, Emil war seit dem 27. nicht mehr da: unbekannte Tage zählen nicht als alkoholfrei.
  assert.deepEqual(short(rankMembers(members, 7, "free", NOW)), [[1, "a", 6], [1, "b", 6], [1, "c", 6], [4, "e", 3], [5, "d", 2]]);
});

test("Mitgliederdaten von anderen werden geprüft", () => {
  const m = normalizeMember("x", { name: "  ", days: { "2026-12-31": [1, "<b>", -5, 1e9, 7], quatsch: [1], "2026-12-30": "x" }, since: 5 });
  assert.deepEqual(m, { uid: "x", name: "Ohne Namen", days: { "2026-12-31": [1, 0, 0, 999] }, since: "", updated: "" });
  assert.equal(normalizeMember("x", null).name, "Ohne Namen");
  assert.equal(rankMembers([m], 7, "free", NOW)[0].value, 0);
});

test("Einladungslink erkennen", () => {
  const id = "AbCdEfGhIjKlMnOpQrSt";
  for (const s of [id, ` ${id} `, `https://example.org/app/#gruppe=${id}`]) assert.equal(readInvite(s), id);
  for (const s of ["", "abc", `${id}x`, "https://example.org/", "https://example.org/#stand=abc"]) assert.equal(readInvite(s), null);
});
