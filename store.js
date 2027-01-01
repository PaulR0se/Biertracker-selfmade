// Einträge und Einstellungen. Ohne Konto liegen die Einträge im Browser, mit Konto in Firebase (siehe cloud.js).

import { KINDS, parseAmount, parseEntries } from "./logic.js?v=5";

export const ENTRIES_KEY = "biertracker.entries";
const PREFS_KEY = "biertracker.prefs";
const PARKED_KEY = `${ENTRIES_KEY}.ohne-konto`;
const PENDING_KEY = `${ENTRIES_KEY}.unterwegs`;

export const state = {
  entries: [], // neueste zuerst
  storageWorks: true,
  connecting: false, // Konto vorhanden, Einträge aber noch nicht geladen
};
export let prefs = {
  kind: "bier", sizes: {}, range: "7", name: "",
  account: "", // uid des Kontos, zu dem dieses Gerät gehört
  signedIn: false, // beim Start gleich mit Firebase verbinden
  group: "", rankDays: 7, rankBy: "drinks", invite: "",
};

const newestFirst = (list) => [...list].sort((a, b) => b.t - a.t);
let remoteSave = null;

export function readLocal() {
  let text = null;
  try {
    text = localStorage.getItem(ENTRIES_KEY);
  } catch {
    state.storageWorks = false;
  }
  if (!state.storageWorks) return remoteSave ? [] : state.entries;
  if (text === null) return [];
  try {
    return parseEntries(text);
  } catch {
    // Unlesbare Daten nicht überschreiben, sondern beiseitelegen.
    try { localStorage.setItem(`${ENTRIES_KEY}.defekt`, text); } catch { /* dann bleibt nur der Originalwert */ }
    return [];
  }
}

function writeLocal(list) {
  try {
    if (list.length) localStorage.setItem(ENTRIES_KEY, JSON.stringify(list));
    else localStorage.removeItem(ENTRIES_KEY);
  } catch {
    state.storageWorks = false;
  }
}

export function loadLocal() { state.entries = newestFirst(readLocal()); }

/** Ändert die Einträge. Liest lokal vorher neu, damit ein zweiter offener Tab nichts überschreibt. */
export function change(fn) {
  const before = remoteSave ? state.entries : readLocal();
  state.entries = newestFirst(fn(before));
  if (remoteSave) remoteSave(before, state.entries);
  else writeLocal(state.entries);
}

/** Ab jetzt gehen Änderungen über save(vorher, nachher) ins Konto. */
export function useRemote(save) {
  remoteSave = save;
  state.connecting = false;
}
export function setRemoteEntries(list) { state.entries = newestFirst(list); }

export const isRemote = () => remoteSave !== null;

export function removeLocal(ids) {
  const gone = new Set(ids);
  writeLocal(readLocal().filter((e) => !gone.has(e.id)));
}

// Wer beim Anmelden seine Geräte-Einträge nicht ins Konto übernimmt, bekommt sie nach dem Abmelden zurück.
export function parkLocal() {
  try {
    const text = localStorage.getItem(ENTRIES_KEY);
    if (text !== null) localStorage.setItem(PARKED_KEY, text);
    localStorage.removeItem(ENTRIES_KEY);
  } catch { state.storageWorks = false; }
}
export function unparkLocal() {
  try {
    const text = localStorage.getItem(PARKED_KEY);
    if (text !== null && localStorage.getItem(ENTRIES_KEY) === null) localStorage.setItem(ENTRIES_KEY, text);
    localStorage.removeItem(PARKED_KEY);
  } catch { state.storageWorks = false; }
}

// Firebase schreibt erst kurz nach dem Tippen auf das Gerät. Damit nichts verloren geht, wenn die App genau dann
// geschlossen wird, stehen neue Einträge hier, bis der Server sie bestätigt.
export function readPending(uid) {
  try {
    const saved = JSON.parse(localStorage.getItem(PENDING_KEY));
    return saved?.uid === uid ? parseEntries(JSON.stringify(saved.entries)) : [];
  } catch {
    return [];
  }
}
function writePending(uid, entries) {
  try {
    if (entries.length) localStorage.setItem(PENDING_KEY, JSON.stringify({ uid, entries }));
    else localStorage.removeItem(PENDING_KEY);
  } catch { /* dann gilt nur, was Firebase selbst sichert */ }
}
export const addPending = (uid, entries) => { if (entries.length) writePending(uid, [...readPending(uid), ...entries]); };
export function dropPending(uid, ids) {
  const gone = new Set(ids);
  const pending = readPending(uid);
  if (pending.some((e) => gone.has(e.id))) writePending(uid, pending.filter((e) => !gone.has(e.id)));
}

export function loadPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY)) ?? {};
    const isKind = (id) => KINDS.some((k) => k.id === id);
    if (isKind(saved.kind)) prefs.kind = saved.kind;
    // Die erste Fassung merkte sich nur eine Größe, die fürs Bier.
    const sizes = saved.sizes ?? { bier: saved.ml };
    for (const k of KINDS) if (parseAmount(sizes[k.id], "ml") !== null) prefs.sizes[k.id] = sizes[k.id];
    if (["7", "30", "12"].includes(saved.range)) prefs.range = saved.range;
    if ([7, 30].includes(saved.rankDays)) prefs.rankDays = saved.rankDays;
    if (["drinks", "free"].includes(saved.rankBy)) prefs.rankBy = saved.rankBy;
    for (const key of ["name", "account", "group", "invite"]) if (typeof saved[key] === "string") prefs[key] = saved[key];
    prefs.signedIn = saved.signedIn === true;
  } catch { /* Standardwerte reichen */ }
}

export function savePrefs(patch) {
  loadPrefs(); // ein zweiter Tab kann inzwischen etwas geändert haben
  prefs = { ...prefs, ...patch };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* nur Komfort */ }
}
