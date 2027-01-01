// Oberfläche für Konto, Gruppen und Rangliste.

import * as cloud from "./cloud.js?v=5";
import { KINDS, MAX_NAME, memberStats, mergeEntries, monthPatches, rankMembers, readInvite } from "./logic.js?v=5";
import {
  addPending, dropPending, parkLocal, prefs, readLocal, readPending, removeLocal, savePrefs, setRemoteEntries, state,
  unparkLocal, useRemote,
} from "./store.js?v=5";
import { $, appUrl, el, plural, present, segments, shareLink, swatch, toast } from "./ui.js?v=5";

export const INVITE_HASH = "#gruppe=";

let render = () => {}; // zeichnet die eigene Ansicht neu, kommt aus app.js
let user = null;
let leaving = false; // Abmelden oder Löschen läuft
let synced = false; // Einträge sind mit dem Server abgeglichen
let stops = []; // laufende Abonnements
const ready = withResolvers(); // erfüllt, sobald die Einträge aus dem Konto da sind
let profile = { name: "", groups: [] };
let watched = { gid: "", stop: () => {}, group: null, members: [] };
const published = new Map(); // gid → zuletzt gesendeter Stand

// ---------- Fehlertexte ----------

const MESSAGES = {
  "auth/email-already-in-use": "Für diese E-Mail-Adresse gibt es schon ein Konto. Melde dich an.",
  "auth/invalid-email": "Diese E-Mail-Adresse ist ungültig.",
  "auth/missing-email": "Bitte gib deine E-Mail-Adresse ein.",
  "auth/missing-password": "Bitte gib dein Passwort ein.",
  "auth/weak-password": "Das Passwort ist zu einfach. Nimm mindestens 8 Zeichen.",
  "auth/password-does-not-meet-requirements": "Das Passwort ist zu einfach. Nimm mindestens 8 Zeichen.",
  "auth/invalid-credential": "E-Mail-Adresse oder Passwort stimmt nicht.",
  "auth/wrong-password": "E-Mail-Adresse oder Passwort stimmt nicht.",
  "auth/user-not-found": "E-Mail-Adresse oder Passwort stimmt nicht.",
  "auth/user-disabled": "Dieses Konto ist gesperrt.",
  "auth/too-many-requests": "Zu viele Versuche. Warte ein paar Minuten.",
  "auth/network-request-failed": "Keine Verbindung. Prüfe dein Internet.",
  "auth/admin-restricted-operation": "Neue Konten sind gerade nicht möglich. Frag, wer die App betreibt.",
  "auth/operation-not-allowed": "Neue Konten sind gerade nicht möglich. Frag, wer die App betreibt.",
  timeout: "Keine Antwort vom Server. Prüfe dein Internet.",
  unavailable: "Keine Verbindung. Prüfe dein Internet.",
  "permission-denied": "Das ist nicht erlaubt.",
  "resource-exhausted": "Das Tageslimit der Datenbank ist erreicht. Morgen geht es weiter.",
};
const explain = (err) => {
  console.error(err);
  return MESSAGES[err?.code] ?? "Das hat nicht geklappt. Versuch es noch einmal.";
};

/** Führt eine Aktion aus, sperrt solange den Knopf und zeigt Fehler im angegebenen Element. */
async function attempt(button, errorId, action) {
  $(errorId).textContent = "";
  button.disabled = true;
  try {
    await action();
  } catch (err) {
    $(errorId).textContent = err.userMessage ?? explain(err);
  } finally {
    button.disabled = false;
  }
}
const stopWith = (userMessage) => { throw Object.assign(new Error(userMessage), { userMessage }); };

// ---------- Verbindung und Abgleich ----------

function withResolvers() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

async function connect() {
  try {
    await cloud.load(onUser);
  } catch (err) {
    console.error(err);
    toast("Dein Konto ist gerade nicht erreichbar", [["Nochmal", connect]]);
    throw err;
  }
}

function onUser(next) {
  if (leaving) return;
  if (!next) {
    // Anderswo abgemeldet oder Konto gelöscht
    if (user || prefs.signedIn) reset();
    return;
  }
  if (user?.uid === next.uid) return;
  user = next;
  savePrefs({ signedIn: true });
  let first = true;
  stops = [
    cloud.watchEntries((list, isSynced) => {
      synced = isSynced;
      if (first) {
        first = false;
        start(list);
      } else if (Object.keys(monthPatches(state.entries, list)).length) {
        setRemoteEntries(list);
        render();
      }
      publish();
    }, (err) => toast(explain(err))),
    cloud.watchProfile((next) => {
      profile = next;
      if (profile.name) savePrefs({ name: profile.name });
      watchSelected();
      renderAccount();
      publish();
    }, (err) => toast(explain(err))),
  ];
  renderAccount();
}

/** Erste Daten aus dem Konto sind da: umschalten und Einträge dieses Geräts einordnen. */
function start(list) {
  const local = readLocal();
  const pending = readPending(user.uid);
  useRemote(save);
  setRemoteEntries(mergeEntries(list, pending));
  if (pending.length) save(list, state.entries);
  ready.resolve();
  if (!local.length) savePrefs({ account: user.uid });
  else if (prefs.account === user.uid) upload(local); // beim Verbinden oder ohne Netz eingetragen
  else {
    $("migrate-text").textContent = `Auf diesem Gerät ${local.length === 1 ? "liegt ein Eintrag" : `liegen ${local.length} Einträge`} ohne Konto. Gehören sie dir?`;
    $("migrate-dialog").showModal();
  }
  render();
  if (!$("migrate-dialog").open) resumeInvite();
}

function resumeInvite() {
  if (prefs.invite) openInvite(prefs.invite);
}
$("migrate-dialog").addEventListener("close", resumeInvite); // eine Frage nach der anderen

async function save(before, after) {
  const { uid } = user;
  const ids = (list) => list.map((e) => e.id);
  const old = new Set(ids(before));
  const kept = new Set(ids(after));
  const waiting = new Set(ids(readPending(uid)));
  const added = after.filter((e) => !old.has(e.id));
  addPending(uid, added.filter((e) => !waiting.has(e.id)));
  dropPending(uid, ids(before.filter((e) => !kept.has(e.id))));
  try {
    await cloud.saveEntries(before, after);
    dropPending(uid, [...ids(added), ...waiting]);
  } catch (err) {
    toast(explain(err));
  }
}

async function upload(local) {
  savePrefs({ account: user.uid });
  const before = state.entries;
  const after = mergeEntries(before, local);
  setRemoteEntries(after);
  render();
  try {
    await cloud.saveEntries(before, after);
    removeLocal(local.map((e) => e.id)); // erst löschen, wenn der Server sie hat
  } catch (err) {
    toast(explain(err));
  }
}

$("migrate-yes").addEventListener("click", () => {
  $("migrate-dialog").close();
  const local = readLocal();
  upload(local);
  toast(`${plural(local.length, "Eintrag", "Einträge")} übernommen`);
});
$("migrate-no").addEventListener("click", () => {
  $("migrate-dialog").close();
  parkLocal();
  savePrefs({ account: user.uid });
});

/** Nach Abmelden oder Löschen: Gerät wieder in den Zustand ohne Konto bringen. */
function reset() {
  leaving = true;
  if (user) dropPending(user.uid, readPending(user.uid).map((e) => e.id));
  savePrefs({ signedIn: false, account: "", group: "", invite: "" });
  unparkLocal();
  location.reload();
}

function stopAll() {
  stops.forEach((stop) => stop());
  stops = [];
  watched.stop();
}

/** Schickt den eigenen Stand an alle Gruppen, wenn er sich geändert hat. */
export function publish() {
  if (!user || !synced || leaving) return;
  const member = ownMember();
  const text = JSON.stringify(member);
  for (const gid of profile.groups) {
    if (published.get(gid) === text) continue;
    published.set(gid, text);
    cloud.publish(gid, member).catch(() => {
      published.delete(gid);
      checkMembership(gid);
    });
  }
}
const ownMember = (name = profile.name || prefs.name || "Ohne Namen") => ({ name, ...memberStats(state.entries, new Date()) });

// ---------- Konto-Dialog ----------

let mode = "signin";

function setMode(next) {
  mode = next;
  const isNew = mode === "signup";
  $("login-title").textContent = isNew ? "Konto anlegen" : "Anmelden";
  $("login-submit").textContent = isNew ? "Konto anlegen" : "Anmelden";
  $("login-switch").textContent = isNew ? "Ich habe schon ein Konto" : "Neues Konto anlegen";
  $("login-forgot").hidden = isNew;
  $("login-privacy").hidden = !isNew;
  $("login-password").autocomplete = isNew ? "new-password" : "current-password";
  $("login-error").textContent = "";
  $("login-info").textContent = "";
}

export function openAccount(startMode = "signin") {
  setMode(startMode);
  renderAccount();
  $("account-name").value = profile.name || prefs.name;
  $("account-error").textContent = "";
  $("account-info").textContent = "";
  $("delete-password").value = "";
  $("account-dialog").showModal();
}

$("open-account").addEventListener("click", () => openAccount());
$("login-switch").addEventListener("click", () => setMode(mode === "signin" ? "signup" : "signin"));

$("login-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const email = $("login-email").value.trim();
  const password = $("login-password").value;
  $("login-info").textContent = "";
  attempt($("login-submit"), "login-error", async () => {
    if (mode === "signup" && password.length < 8) stopWith(MESSAGES["auth/weak-password"]);
    await connect();
    await (mode === "signup" ? cloud.signUp : cloud.signIn)(email, password);
    await ready.promise; // vorher würde ein neuer Eintrag noch als „ohne Konto“ gelten
    $("login-password").value = "";
    $("account-dialog").close();
    toast(mode === "signup" ? "Konto angelegt, du bist angemeldet" : "Du bist angemeldet");
  });
});

$("login-forgot").addEventListener("click", () => {
  $("login-info").textContent = "";
  attempt($("login-forgot"), "login-error", async () => {
    const email = $("login-email").value.trim();
    if (!email) stopWith("Gib oben deine E-Mail-Adresse ein und tippe dann noch einmal hier.");
    await connect();
    await cloud.resetPassword(email).catch((err) => { if (err.code !== "auth/user-not-found") throw err; });
    $("login-info").textContent = "Falls es zu dieser Adresse ein Konto gibt, ist eine E-Mail unterwegs. Schau auch im Spam-Ordner nach.";
  });
});

$("account-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = $("account-name").value.trim();
  if (!name) return;
  savePrefs({ name });
  $("account-info").textContent = "Name gespeichert.";
  cloud.saveName(name).catch((err) => { $("account-info").textContent = explain(err); });
});

$("sign-out").addEventListener("click", () => attempt($("sign-out"), "account-error", async () => {
  await cloud.flush().catch((err) => {
    if (err.code !== "timeout") throw err;
    stopWith("Es gibt noch Einträge, die nicht hochgeladen sind. Geh ins Internet und melde dich dann ab.");
  });
  leaving = true;
  stopAll();
  await cloud.signOut();
  reset();
}));

$("delete-form").addEventListener("submit", (event) => {
  event.preventDefault();
  attempt($("delete-account"), "account-error", async () => {
    leaving = true;
    stopAll();
    try {
      await cloud.deleteAccount($("delete-password").value, profile.groups);
    } catch (err) {
      // Falsches Passwort oder kein Netz: Konto besteht weiter, also wieder verbinden.
      leaving = false;
      const current = user;
      user = null;
      watched = { gid: "", stop: () => {}, group: null, members: [] };
      onUser(current);
      throw err;
    }
    reset();
  });
});

function renderAccount() {
  $("account-out").hidden = Boolean(user);
  $("account-in").hidden = !user;
  $("open-account").textContent = user || prefs.signedIn ? "Konto" : "Anmelden";
  $("account-email").textContent = user?.email ?? "";
  $("storage-text").textContent = user || prefs.signedIn
    ? "Deine Einträge liegen in deinem Konto und sind auf allen Geräten gleich, auf denen du angemeldet bist. Ohne Internet eingetragene Getränke werden später hochgeladen."
    : "Deine Einträge liegen nur in diesem Browser auf diesem Gerät. Wenn du die Browserdaten löschst, sind sie weg. Speichere deshalb ab und zu eine Sicherung oder leg dir ein Konto an.";
  renderRanking();
}

// ---------- Rangliste ----------

function watchSelected() {
  const gid = profile.groups.includes(prefs.group) ? prefs.group : (profile.groups[0] ?? "");
  if (gid === watched.gid) return;
  watched.stop();
  const next = { gid, stop: () => {}, group: null, members: [] };
  watched = next;
  if (!gid) return;
  next.stop = cloud.watchGroup(gid,
    (group) => { next.group = group; if (watched === next) { renderRanking(); renderManage(); } },
    (members) => { next.members = members; if (watched === next) { renderRanking(); renderManage(); } },
    () => { if (watched === next && !leaving) checkMembership(gid); });
}

const checking = new Set();
/** Zugriff verweigert: Wurde man entfernt oder die Gruppe aufgelöst, verschwindet sie aus dem Profil. */
async function checkMembership(gid) {
  if (checking.has(gid) || leaving || !profile.groups.includes(gid)) return;
  checking.add(gid);
  const name = watched.gid === gid ? watched.group?.name : "";
  try {
    if (await cloud.isStillMember(gid)) return;
    await cloud.forgetGroup(gid);
    if ($("manage-dialog").open) $("manage-dialog").close();
    toast(`Du bist nicht mehr in der Gruppe${name ? ` „${name}“` : ""}, oder sie wurde aufgelöst`);
  } catch (err) {
    console.error(err);
  } finally {
    checking.delete(gid);
  }
}

function renderRanking() {
  const { group, members } = watched;
  const hasGroup = Boolean(user && watched.gid);
  $("rank-out").hidden = hasGroup;
  $("rank-in").hidden = !hasGroup;
  $("rank-days").hidden = !hasGroup;
  $("rank-start").textContent = user ? "Gruppe gründen oder beitreten" : "Anmelden oder Konto anlegen";
  $("rank-start").hidden = !user && prefs.signedIn; // Verbindung wird gerade aufgebaut
  if (!hasGroup) return;

  $("group-name").textContent = group?.name ?? "";
  $("group-next").hidden = profile.groups.length < 2;
  for (const b of $("rank-days").children) b.setAttribute("aria-pressed", String(Number(b.dataset.days) === prefs.rankDays));
  for (const b of $("rank-by").children) b.setAttribute("aria-pressed", String(b.dataset.by === prefs.rankBy));

  const rows = rankMembers(members, prefs.rankDays, prefs.rankBy, new Date());
  const max = Math.max(1, ...rows.map((r) => r.value));
  const byKind = prefs.rankBy === "drinks";
  const total = KINDS.map((_, i) => ({ count: rows.reduce((s, r) => s + r.parts[i].count, 0) }));
  const kinds = byKind ? present(total) : [];
  $("rank-legend").replaceChildren(...(kinds.length < 2 ? [] : kinds.map((p) => el("li", {}, swatch(p.kind), p.kind.label))));
  $("rank-list").replaceChildren(...rows.map((r) => {
    const bar = el("div", { className: byKind ? "bar-row" : "bar-row plain" }, ...(byKind ? segments(r.parts) : [el("i")]));
    bar.style.width = `${(r.value / max) * 100}%`;
    const isMe = r.uid === user.uid;
    return el("li", { className: isMe ? "me" : "" },
      el("span", { className: "place", textContent: `${r.rank}.` }),
      el("div", {}, el("span", { className: "who", textContent: isMe ? `${r.name} (du)` : r.name }), r.value ? bar : ""),
      el("b", { textContent: r.value }));
  }));
  $("rank-alone").hidden = members.length !== 1;
}

$("rank-days").addEventListener("click", (e) => {
  if (!e.target.dataset.days) return;
  savePrefs({ rankDays: Number(e.target.dataset.days) });
  renderRanking();
});
$("rank-by").addEventListener("click", (e) => {
  if (!e.target.dataset.by) return;
  savePrefs({ rankBy: e.target.dataset.by });
  renderRanking();
});
$("group-next").addEventListener("click", () => {
  const next = profile.groups[(profile.groups.indexOf(watched.gid) + 1) % profile.groups.length];
  savePrefs({ group: next });
  watchSelected();
  renderRanking();
});
$("rank-start").addEventListener("click", () => (user ? openGroupDialog() : openAccount("signup")));
$("group-more").addEventListener("click", openGroupDialog);
$("group-invite").addEventListener("click", () =>
  shareLink(appUrl() + INVITE_HASH + watched.gid, `Komm in unsere Biertracker-Gruppe „${watched.group?.name ?? ""}“:`, $("rank-status"), $("rank-url")));

// ---------- Gruppe gründen und beitreten ----------

function openGroupDialog() {
  $("group-form").reset();
  $("paste-form").reset();
  $("group-your-name").value = profile.name || prefs.name;
  $("group-error").textContent = "";
  $("paste-error").textContent = "";
  $("group-dialog").showModal();
}

function readName(id) {
  const name = $(id).value.trim().slice(0, MAX_NAME);
  if (!name) stopWith("Bitte gib einen Namen ein, unter dem dich die anderen sehen.");
  return name;
}

$("group-form").addEventListener("submit", (event) => {
  event.preventDefault();
  attempt($("group-create"), "group-error", async () => {
    const title = $("group-title-input").value.trim();
    if (!title) stopWith("Bitte gib der Gruppe einen Namen.");
    const gid = await cloud.createGroup(title, ownMember(readName("group-your-name")));
    select(gid);
    $("group-dialog").close();
    toast("Gruppe gegründet. Lade jetzt deine Freunde ein.");
  });
});

$("paste-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const gid = readInvite($("paste-link").value);
  if (!gid) {
    $("paste-error").textContent = "Das ist kein gültiger Einladungslink.";
    return;
  }
  $("group-dialog").close();
  openInvite(gid);
});

function select(gid) {
  savePrefs({ group: gid });
  watchSelected();
  renderRanking();
  $("ranking").scrollIntoView({ block: "start" });
}

let invited = "";

/** Einladung öffnen; ohne Anmeldung wird sie gemerkt und danach fortgesetzt. */
export async function openInvite(gid) {
  if (!cloud.available) return;
  savePrefs({ invite: gid });
  if (!user) {
    if (prefs.signedIn) return; // onUser macht weiter, sobald die Verbindung steht
    openAccount("signup");
    $("login-info").textContent = "Du bist in eine Gruppe eingeladen. Leg dir ein kostenloses Konto an oder melde dich an, dann geht es weiter.";
    return;
  }
  try {
    const group = await cloud.getGroup(gid);
    savePrefs({ invite: "" });
    if (!group) return toast("Diese Gruppe gibt es nicht mehr");
    if (profile.groups.includes(gid) || (await cloud.isStillMember(gid))) {
      if (!profile.groups.includes(gid)) await cloud.joinGroup(gid, ownMember());
      select(gid);
      return toast("Du bist schon in dieser Gruppe");
    }
    if (!group.open) return toast("Diese Gruppe nimmt gerade niemanden auf");
    invited = gid;
    $("join-title").textContent = `Gruppe „${group.name}“`;
    $("join-name").value = profile.name || prefs.name;
    $("join-error").textContent = "";
    if (!$("join-dialog").open) $("join-dialog").showModal();
  } catch (err) {
    toast(explain(err));
  }
}

$("join-form").addEventListener("submit", (event) => {
  event.preventDefault();
  attempt($("join-submit"), "join-error", async () => {
    await cloud.joinGroup(invited, ownMember(readName("join-name")));
    select(invited);
    $("join-dialog").close();
    toast("Du bist dabei");
  });
});

// ---------- Gruppe verwalten ----------

let confirmLeave = false;

$("group-manage").addEventListener("click", () => {
  confirmLeave = false;
  $("manage-error").textContent = "";
  renderManage();
  $("manage-dialog").showModal();
});

function renderManage() {
  const { group, members, gid } = watched;
  if (!user || !group) return;
  const isOwner = group.owner === user.uid;
  $("manage-title").textContent = group.name;
  $("manage-open-row").hidden = !isOwner;
  $("manage-open").checked = group.open;
  $("manage-members").replaceChildren(...[...members].sort((a, b) => a.name.localeCompare(b.name, "de")).map((m) => {
    const row = el("li", {}, el("span", { textContent: m.uid === user.uid ? `${m.name} (du)` : m.name }));
    if (isOwner && m.uid !== user.uid) {
      const b = el("button", { type: "button", className: "danger", textContent: "Entfernen" });
      b.setAttribute("aria-label", `${m.name} entfernen`);
      b.addEventListener("click", () => attempt(b, "manage-error", () => cloud.removeMember(gid, m.uid)));
      row.append(b);
    }
    return row;
  }));
  const what = isOwner ? "auflösen" : "verlassen";
  $("group-leave").textContent = confirmLeave ? `Ja, Gruppe ${what}` : `Gruppe ${what}`;
  $("leave-hint").textContent = !confirmLeave ? "" : isOwner ? "Die Rangliste verschwindet dann für alle." : "Dein Stand verschwindet dann aus der Rangliste.";
}

$("manage-open").addEventListener("change", (e) => attempt(e.target, "manage-error", () => cloud.setGroupOpen(watched.gid, e.target.checked)));

$("group-leave").addEventListener("click", () => {
  if (!confirmLeave) {
    confirmLeave = true;
    renderManage();
    return;
  }
  attempt($("group-leave"), "manage-error", async () => {
    const { gid } = watched;
    watched.stop(); // sonst meldet das Abonnement den Verlust des Zugriffs als Fehler
    checking.add(gid);
    try {
      await cloud.leaveGroup(gid);
      published.delete(gid);
      $("manage-dialog").close();
      toast("Erledigt, du bist nicht mehr in der Gruppe");
    } finally {
      checking.delete(gid);
    }
  });
});

// ---------- Start ----------

export function initAccount(renderOwn) {
  if (!cloud.available) return;
  render = renderOwn;
  $("open-account").hidden = false;
  $("ranking").hidden = false;
  renderAccount();
  if (prefs.signedIn) {
    state.connecting = true;
    connect().catch(() => { /* Hinweis steht schon da */ });
  }
}

/** Zeichnet neu, was vom Datum abhängt, und schickt den Stand für den neuen Tag. */
export function onNewDay() {
  if (!cloud.available) return;
  renderRanking();
  publish();
}
