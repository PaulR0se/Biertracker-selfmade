// Prüft firestore.rules gegen den Firebase-Emulator: npm run test:rules
import test, { after, before, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, collectionGroup, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc, writeBatch } from "firebase/firestore";

const G = "AbCdEfGhIjKlMnOpQrSt";
const member = (name = "Anna", extra = {}) => ({ name, days: { "2026-12-31": [1, 0, 0, 0] }, since: "2026-12-01", updated: "2026-12-31", ...extra });
const month = { entries: { a1: { t: 1, kind: "bier", ml: 500, sort: "" } } };
let env;
const db = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-rules",
    firestore: { host: "127.0.0.1", port: 8181, rules: readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8") },
  });
});
after(() => env.cleanup());

// Anna ist Besitzerin, Ben Mitglied, Carl fremd.
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const d = c.firestore();
    await setDoc(doc(d, "users/anna"), { name: "Anna", groups: { [G]: true } });
    await setDoc(doc(d, "users/anna/months/2026-12"), month);
    await setDoc(doc(d, "groups", G), { name: "Stammtisch", owner: "anna", open: true });
    await setDoc(doc(d, "groups", G, "members/anna"), member());
    await setDoc(doc(d, "groups", G, "members/ben"), member("Ben"));
  });
});

test("Einträge: nur die eigenen, auch nicht für Gruppenmitglieder", async () => {
  await assertSucceeds(getDocs(collection(db("anna"), "users/anna/months")));
  await assertSucceeds(setDoc(doc(db("anna"), "users/anna/months/2026-11"), month));
  await assertSucceeds(deleteDoc(doc(db("anna"), "users/anna/months/2026-12")));
  for (const who of ["ben", "carl", null]) {
    await assertFails(getDoc(doc(db(who), "users/anna")));
    await assertFails(getDocs(collection(db(who), "users/anna/months")));
    await assertFails(getDoc(doc(db(who), "users/anna/months/2026-12")));
    await assertFails(setDoc(doc(db(who), "users/anna/months/2026-12"), month));
    await assertFails(deleteDoc(doc(db(who), "users/anna/months/2026-12")));
    await assertFails(getDocs(collectionGroup(db(who), "months")));
    await assertFails(getDocs(collection(db(who), "users")));
  }
});

test("Einträge: nur in der vorgesehenen Form", async () => {
  const d = db("anna");
  await assertFails(setDoc(doc(d, "users/anna/months/quatsch"), month));
  await assertFails(setDoc(doc(d, "users/anna/months/2026-12"), { ...month, extra: 1 }));
  await assertFails(setDoc(doc(d, "users/anna/months/2026-12"), { entries: "x" }));
  await assertFails(setDoc(doc(d, "users/anna"), { admin: true }));
  await assertFails(setDoc(doc(d, "users/anna/anderes/x"), { a: 1 }));
  await assertFails(setDoc(doc(d, "irgendwas/x"), { a: 1 }));
});

test("Gruppe gründen: zusammen mit sich selbst, nicht in fremdem Namen", async () => {
  const id = "ZzZzZzZzZzZzZzZzZzZz";
  const found = (uid, owner, gid = id) => {
    const d = db(uid);
    const batch = writeBatch(d);
    batch.set(doc(d, "groups", gid), { name: "Neu", owner, open: true });
    batch.set(doc(d, "groups", gid, "members", uid), member("Carl"));
    return batch.commit();
  };
  await assertFails(found("carl", "anna"));
  await assertFails(found("carl", "carl", "kurz"));
  await assertSucceeds(found("carl", "carl"));
  await assertFails(found("ben", "ben")); // bestehende Gruppe kapern
});

test("Rangliste: nur Mitglieder sehen die anderen", async () => {
  await assertSucceeds(getDocs(collection(db("ben"), "groups", G, "members")));
  for (const who of ["carl", null]) {
    await assertFails(getDocs(collection(db(who), "groups", G, "members")));
    await assertFails(getDoc(doc(db(who), "groups", G, "members/anna")));
  }
  await assertFails(getDocs(collectionGroup(db("ben"), "members")));
  await assertFails(getDocs(collection(db("ben"), "groups")));
  await assertSucceeds(getDoc(doc(db("carl"), "groups", G))); // Einladung: Name sichtbar
  await assertFails(getDoc(doc(db(null), "groups", G)));
});

test("Beitreten: nur als man selbst und nur bei offener Gruppe", async () => {
  await assertFails(setDoc(doc(db("carl"), "groups", G, "members/dora"), member("Dora")));
  await assertFails(setDoc(doc(db("carl"), "groups/GibtEsNichtGibtEsNic/members/carl"), member("Carl")));
  await assertSucceeds(setDoc(doc(db("carl"), "groups", G, "members/carl"), member("Carl")));
  await assertSucceeds(updateDoc(doc(db("anna"), "groups", G), { open: false }));
  await assertFails(setDoc(doc(db("dora"), "groups", G, "members/dora"), member("Dora")));
  await assertSucceeds(updateDoc(doc(db("ben"), "groups", G, "members/ben"), { updated: "2027-01-01" }));
});

test("Mitglieder ändern nur sich selbst und nur in erlaubter Form", async () => {
  const ben = doc(db("ben"), "groups", G, "members/ben");
  await assertFails(updateDoc(doc(db("ben"), "groups", G, "members/anna"), { days: {} }));
  await assertFails(updateDoc(doc(db("anna"), "groups", G, "members/ben"), { days: {} }));
  await assertFails(updateDoc(ben, { name: "" }));
  await assertFails(updateDoc(ben, { name: "x".repeat(31) }));
  await assertFails(updateDoc(ben, { since: "gestern" }));
  await assertFails(updateDoc(ben, { extra: 1 }));
  await assertFails(updateDoc(ben, { days: Object.fromEntries(Array.from({ length: 32 }, (_, i) => [`d${i}`, [1]])) }));
});

test("Verwalten darf nur, wer die Gruppe gegründet hat", async () => {
  await assertFails(updateDoc(doc(db("ben"), "groups", G), { open: false }));
  await assertFails(updateDoc(doc(db("ben"), "groups", G), { owner: "ben" }));
  await assertFails(updateDoc(doc(db("anna"), "groups", G), { owner: "ben" }));
  await assertFails(deleteDoc(doc(db("ben"), "groups", G)));
  await assertFails(deleteDoc(doc(db("ben"), "groups", G, "members/anna")));
  await assertSucceeds(deleteDoc(doc(db("anna"), "groups", G, "members/ben")));
  await assertFails(getDocs(collection(db("ben"), "groups", G, "members")));
});

test("Austreten und Gruppe auflösen", async () => {
  await assertSucceeds(deleteDoc(doc(db("ben"), "groups", G, "members/ben")));
  const d = db("anna");
  const batch = writeBatch(d);
  batch.delete(doc(d, "groups", G, "members/anna"));
  batch.delete(doc(d, "groups", G));
  await assertSucceeds(batch.commit());
});
