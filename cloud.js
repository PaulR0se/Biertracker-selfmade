// Einzige Stelle, die mit Firebase spricht. Das SDK wird erst geladen, wenn jemand ein Konto benutzt.
//
// users/{uid}                 { name, groups: { gid: true } }        nur für einen selbst lesbar
// users/{uid}/months/{Monat}  { entries: { id: Eintrag } }           nur für einen selbst lesbar
// groups/{gid}                { name, owner, open }
// groups/{gid}/members/{uid}  { name, days, since, updated }         für Gruppenmitglieder lesbar

import { firebaseConfig } from "./firebase-config.js?v=4";
import { entriesFromMonths, monthPatches, normalizeMember } from "./logic.js?v=4";

export const available = Boolean(firebaseConfig);

let fb;
let auth;
let db;
let loading;

const uid = () => auth.currentUser.uid;
const userRef = () => fb.doc(db, "users", uid());
const monthsRef = () => fb.collection(db, "users", uid(), "months");
const groupRef = (gid) => fb.doc(db, "groups", gid);
const membersRef = (gid) => fb.collection(db, "groups", gid, "members");
const memberRef = (gid, member = uid()) => fb.doc(db, "groups", gid, "members", member);

/** Lädt das SDK und meldet jede Änderung der Anmeldung an onUser (Nutzer oder null). */
export function load(onUser) {
  loading ??= (async () => {
    fb = await import("./vendor/firebase.js?v=4");
    const { emulators, ...options } = firebaseConfig;
    const app = fb.initializeApp(options);
    auth = fb.initializeAuth(app, { persistence: [fb.indexedDBLocalPersistence, fb.browserLocalPersistence] });
    auth.languageCode = "de";
    db = fb.initializeFirestore(app, { localCache: fb.persistentLocalCache({ tabManager: fb.persistentMultipleTabManager() }) });
    if (emulators) {
      fb.connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
      fb.connectFirestoreEmulator(db, "127.0.0.1", 8181);
    }
    fb.onAuthStateChanged(auth, onUser);
  })().catch((err) => {
    loading = undefined; // beim nächsten Versuch neu laden
    throw err;
  });
  return loading;
}

// Ohne Netz warten Schreibzugriffe unbegrenzt. Wo jemand auf das Ergebnis wartet, brechen wir ab.
function withTimeout(promise, ms = 12000) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("Zeit abgelaufen"), { code: "timeout" })), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// ---------- Konto ----------

export const signUp = (email, password) => fb.createUserWithEmailAndPassword(auth, email, password);
export const signIn = (email, password) => fb.signInWithEmailAndPassword(auth, email, password);
export const resetPassword = (email) => fb.sendPasswordResetEmail(auth, email);

/** Wartet, bis alles hochgeladen ist. Wirft mit code "timeout", wenn das nicht gelingt. */
export const flush = (ms = 5000) => withTimeout(fb.waitForPendingWrites(db), ms);

/** Entfernt auch die zwischengespeicherten Daten von diesem Gerät. */
async function wipe() {
  await fb.terminate(db);
  await fb.clearIndexedDbPersistence(db).catch(() => { /* ein zweiter Tab ist noch offen */ });
}

export async function signOut() {
  await fb.signOut(auth);
  await wipe();
}

export async function deleteAccount(password, groups) {
  const user = auth.currentUser;
  await fb.reauthenticateWithCredential(user, fb.EmailAuthProvider.credential(user.email, password));
  for (const gid of groups) await quitGroup(gid);
  const months = await withTimeout(fb.getDocsFromServer(monthsRef()));
  const batch = fb.writeBatch(db);
  months.forEach((m) => batch.delete(m.ref));
  batch.delete(userRef());
  await withTimeout(batch.commit());
  await fb.deleteUser(user);
  await wipe();
}

// ---------- Einträge ----------

/** onChange(entries, synced): synced ist false, solange nur der Zwischenspeicher des Geräts bekannt ist. */
export function watchEntries(onChange, onError) {
  return fb.onSnapshot(monthsRef(), { includeMetadataChanges: true },
    (snap) => onChange(entriesFromMonths(snap.docs.map((d) => d.data())), !snap.metadata.fromCache), onError);
}

export function saveEntries(before, after) {
  const batch = fb.writeBatch(db);
  const months = Object.entries(monthPatches(before, after));
  for (const [month, changes] of months) {
    const entries = Object.fromEntries(Object.entries(changes).map(([id, value]) => [id, value ?? fb.deleteField()]));
    batch.set(fb.doc(monthsRef(), month), { entries }, { merge: true });
  }
  return months.length ? batch.commit() : Promise.resolve();
}

// ---------- Profil und Gruppen ----------

/**
 * Neue Gruppen erscheinen erst, wenn der Server das Profil bestätigt hat. Wer eine Gruppe abonniert, während das Profil
 * noch gespeichert wird, kann die Bestätigung verpassen; die Gruppe wäre dann bis zum nächsten Start verschwunden.
 */
export function watchProfile(onChange, onError) {
  let confirmed = null;
  return fb.onSnapshot(userRef(), { includeMetadataChanges: true }, (snap) => {
    const data = snap.data() ?? {};
    const groups = Object.keys(data.groups ?? {});
    confirmed = confirmed && snap.metadata.hasPendingWrites ? confirmed.filter((gid) => groups.includes(gid)) : groups;
    onChange({ name: typeof data.name === "string" ? data.name : "", groups: confirmed });
  }, onError);
}

function saveProfile(patch) {
  const batch = fb.writeBatch(db);
  batch.set(userRef(), patch, { merge: true });
  return batch.commit();
}
export const saveName = (name) => saveProfile({ name });
export const forgetGroup = (gid) => saveProfile({ groups: { [gid]: fb.deleteField() } });

function randomId() {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  while (id.length < 20) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      if (byte < 248 && id.length < 20) id += letters[byte % 62]; // 248 = 4 · 62, damit jedes Zeichen gleich wahrscheinlich ist
    }
  }
  return id;
}

export async function createGroup(name, member) {
  const gid = randomId();
  const batch = fb.writeBatch(db);
  batch.set(groupRef(gid), { name, owner: uid(), open: true });
  batch.set(memberRef(gid), member);
  // Erst wenn die Gruppe auf dem Server steht, kommt sie ins Profil. Sonst würde die App zu früh darauf zugreifen.
  await withTimeout(batch.commit());
  await withTimeout(saveProfile({ name: member.name, groups: { [gid]: true } }));
  return gid;
}

/** Name und Zustand einer Gruppe, oder null, wenn es sie nicht gibt. */
export async function getGroup(gid) {
  const snap = await withTimeout(fb.getDocFromServer(groupRef(gid)));
  return snap.exists() ? snap.data() : null;
}

export async function joinGroup(gid, member) {
  const batch = fb.writeBatch(db);
  batch.set(memberRef(gid), member);
  await withTimeout(batch.commit());
  await withTimeout(saveProfile({ name: member.name, groups: { [gid]: true } }));
}

/** Tritt aus, oder löst die Gruppe auf, wenn sie einem gehört. */
async function quitGroup(gid) {
  const group = await getGroup(gid);
  if (!group) return;
  const batch = fb.writeBatch(db);
  if (group.owner === uid()) {
    (await withTimeout(fb.getDocsFromServer(membersRef(gid)))).forEach((m) => batch.delete(m.ref));
    batch.delete(groupRef(gid));
  } else {
    batch.delete(memberRef(gid));
  }
  await withTimeout(batch.commit());
}
export async function leaveGroup(gid) {
  await quitGroup(gid);
  await withTimeout(forgetGroup(gid));
}

export const setGroupOpen = (gid, open) => withTimeout(fb.updateDoc(groupRef(gid), { open }));

export async function removeMember(gid, member) {
  const batch = fb.writeBatch(db);
  batch.delete(memberRef(gid, member));
  await withTimeout(batch.commit());
}

/** update statt set: Wer entfernt wurde, tritt dadurch nicht versehentlich wieder bei. */
export const publish = (gid, member) => fb.updateDoc(memberRef(gid), member);

export const isStillMember = async (gid) => (await withTimeout(fb.getDocFromServer(memberRef(gid)))).exists();

export function watchGroup(gid, onGroup, onMembers, onError) {
  const stop = [
    fb.onSnapshot(groupRef(gid), (snap) => { if (snap.exists()) onGroup(snap.data()); }, onError),
    fb.onSnapshot(membersRef(gid), (snap) => onMembers(snap.docs.map((d) => normalizeMember(d.id, d.data()))), onError),
  ];
  return () => stop.forEach((s) => s());
}
