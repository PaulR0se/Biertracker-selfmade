import {
  addDays, axisTicks, buildOverview, dayKey, decodeSnapshot, encodeSnapshot, mergeEntries, parseEntries, parseLitres,
  startOfDay, toInputValue,
} from "./logic.js";
import { drawMat } from "./mat.js";

const KEY = "biertracker.entries";
const PREFS_KEY = "biertracker.prefs";
const HASH = "#stand=";
const PAGE_SIZE = 20;

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// ---------- Texte und Zahlen ----------

const format = (options) => {
  const f = new Intl.DateTimeFormat("de-DE", options);
  return (d) => f.format(d);
};
const fmtTime = format({ hour: "2-digit", minute: "2-digit" });
const fmtDate = format({ day: "numeric", month: "long", year: "numeric" });
const fmtDay = format({ weekday: "long", day: "numeric", month: "long" });
const fmtDayYear = format({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
const fmtShort = format({ day: "numeric", month: "numeric" });
const fmtWeekday = format({ weekday: "short" });
const fmtMonth = format({ month: "long", year: "numeric" });
const fmtMonthShort = format({ month: "short" });

const number = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
const oneDecimal = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });
const litres = (ml) => `${number.format(ml / 1000)} l`;
const beers = (n) => (n === 1 ? "1 Bier" : `${n} Biere`);

function dayName(d, now) {
  const key = dayKey(d);
  if (key === dayKey(now)) return "Heute";
  if (key === dayKey(addDays(now, -1))) return "Gestern";
  return d.getFullYear() === now.getFullYear() ? fmtDay(d) : fmtDayYear(d);
}

// ---------- Speicher ----------

let storageWorks = true;
let entries = [];
let prefs = { ml: 500, range: "7", name: "" };

function readEntries() {
  let text = null;
  try {
    text = localStorage.getItem(KEY);
  } catch {
    storageWorks = false;
  }
  if (!storageWorks) return entries;
  if (text === null) return [];
  try {
    return parseEntries(text);
  } catch {
    // Unlesbare Daten nicht überschreiben, sondern beiseitelegen.
    try { localStorage.setItem(`${KEY}.defekt`, text); } catch { /* dann bleibt nur der Originalwert */ }
    return [];
  }
}

/** Liest vor jeder Änderung neu, damit ein zweiter offener Tab nichts überschreibt. */
function change(fn) {
  entries = fn(readEntries()).sort((a, b) => b.t - a.t);
  try {
    localStorage.setItem(KEY, JSON.stringify(entries));
  } catch {
    storageWorks = false;
  }
}

function loadPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY)) ?? {};
    if (Number.isInteger(saved.ml) && parseLitres(saved.ml / 1000) !== null) prefs.ml = saved.ml;
    if (["7", "30", "12"].includes(saved.range)) prefs.range = saved.range;
    if (typeof saved.name === "string") prefs.name = saved.name;
  } catch { /* Standardwerte reichen */ }
}

function savePrefs(patch) {
  prefs = { ...prefs, ...patch };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* nur Komfort */ }
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

// ---------- Übersicht zeichnen ----------

function renderFigures(target, o) {
  const items = [
    [String(o.count), o.count === 1 ? "Bier" : "Biere"],
    [oneDecimal.format(o.ml / 1000), "Liter"],
  ];
  if (o.trackedDays > 0) items.push([String(o.freeDays), o.freeDays === 1 ? "Tag ohne Bier" : "Tage ohne Bier"]);
  target.replaceChildren(...items.map(([value, label]) => el("div", {}, el("dt", { textContent: label }), el("dd", { textContent: value }))));
}

function compareText(o, range) {
  if (o.prevCount === null) return "";
  const before = range === "12" ? "im gleichen Zeitraum davor" : `in den ${range} Tagen davor`;
  const diff = o.count - o.prevCount;
  if (diff === 0) return `Genauso viele wie ${before}.`;
  return `${beers(Math.abs(diff))} ${diff > 0 ? "mehr" : "weniger"} als ${before} (${o.prevCount}).`;
}

function renderChart(target, o, range, now) {
  const { buckets } = o;
  const last = buckets.length - 1;
  const max = Math.max(...buckets.map((b) => b.count));
  const ticks = axisTicks(max);
  const top = ticks.at(-1);
  const isToday = (b) => dayKey(b.start) === dayKey(now);
  const longName = (b) => (range === "12" ? fmtMonth(b.start) : dayName(b.start, now));
  const summary = (b) => (b.count ? `${beers(b.count)}, ${litres(b.ml)}` : "kein Bier");

  const plot = el("div", { className: "plot" });
  for (const v of ticks) {
    const line = el("div", { className: "grid" }, el("span", { textContent: v }));
    line.style.bottom = `${(v / top) * 100}%`;
    plot.append(line);
  }

  const tip = el("div", { className: "tip", hidden: true });
  const cols = el("div", { className: "cols" });
  const labelled = max > 0 ? buckets.findLastIndex((b) => b.count === max) : -1;
  buckets.forEach((b, i) => {
    const col = el("div", { className: "col" });
    if (b.count) {
      const bar = el("i");
      bar.style.height = `${(b.count / top) * 100}%`;
      col.append(bar);
    }
    if (i === labelled) {
      const value = el("b", { textContent: b.count });
      value.style.bottom = `${(b.count / top) * 100}%`;
      col.append(value);
    }
    const show = () => {
      tip.replaceChildren(el("strong", { textContent: longName(b) }), el("br"), summary(b));
      tip.hidden = false;
      const half = tip.offsetWidth / 2;
      const center = plot.offsetLeft + col.offsetLeft + col.offsetWidth / 2;
      tip.style.left = `${Math.min(Math.max(center, half), chart.clientWidth - half)}px`;
    };
    col.addEventListener("pointerenter", show);
    col.addEventListener("click", show);
    cols.append(col);
  });
  cols.addEventListener("pointerleave", () => { tip.hidden = true; });
  plot.append(cols);
  if (max === 0) plot.append(el("p", { className: "empty", textContent: "In diesem Zeitraum ist nichts eingetragen." }));

  const axis = el("div", { className: `ticks${range === "30" ? " dense" : ""}` });
  buckets.forEach((b, i) => {
    let text = "";
    if (range === "7") text = isToday(b) ? "Heute" : fmtWeekday(b.start);
    else if (range === "12") text = fmtMonthShort(b.start).slice(0, 3);
    else if (i === last) text = isToday(b) ? "Heute" : fmtShort(b.start);
    else if ((last - i) % 7 === 0) text = fmtShort(b.start);
    // Auf schmalen Bildschirmen passt nur jeder zweite Monatsname (siehe .extra im CSS).
    const extra = range === "12" && (last - i) % 2 === 1;
    axis.append(el("span", {}, ...(text ? [el("em", { textContent: text, className: extra ? "extra" : "" })] : [])));
  });

  const chart = el("div", { className: "chart" }, plot, axis, tip);
  plot.setAttribute("role", "img");
  plot.setAttribute("aria-label", `Biere pro ${range === "12" ? "Monat" : "Tag"}. Die Zahlen stehen in der Tabelle darunter.`);
  axis.setAttribute("aria-hidden", "true");

  const head = el("tr", {}, ...[range === "12" ? "Monat" : "Tag", "Biere", "Menge"].map((t) => el("th", { textContent: t, scope: "col" })));
  const rows = buckets.toReversed().map((b) =>
    el("tr", {}, el("th", { textContent: longName(b), scope: "row" }), el("td", { textContent: b.count }), el("td", { textContent: litres(b.ml) })));
  const details = el("details", { open: target.querySelector("details")?.open ?? false },
    el("summary", { textContent: "Als Tabelle anzeigen" }),
    el("table", {}, el("thead", {}, head), el("tbody", {}, ...rows)));

  target.replaceChildren(chart, details);
}

// ---------- Eigene Ansicht ----------

let shownEntries = PAGE_SIZE;
let renderedDay = "";

function renderHistory(now) {
  const list = entries.slice(0, shownEntries);
  const totals = new Map();
  for (const e of entries) {
    const key = dayKey(new Date(e.t));
    totals.set(key, (totals.get(key) ?? 0) + 1);
  }
  const nodes = [];
  let key = "";
  for (const e of list) {
    const d = new Date(e.t);
    if (dayKey(d) !== key) {
      key = dayKey(d);
      nodes.push(el("h3", {}, dayName(d, now), el("span", { textContent: beers(totals.get(key)) })), el("ul"));
    }
    const edit = el("button", { type: "button", textContent: "Ändern" });
    edit.setAttribute("aria-label", `Bier von ${fmtTime(d)} Uhr ändern`);
    edit.addEventListener("click", () => openEntry(e));
    nodes.at(-1).append(el("li", {},
      el("span", { textContent: fmtTime(d) }), el("span", { textContent: litres(e.ml) }), el("span", { textContent: e.sort }), edit));
  }
  if (!nodes.length) nodes.push(el("p", { className: "empty", textContent: "Hier erscheinen deine Biere, sobald du das erste einträgst." }));
  $("history").replaceChildren(...nodes);
  $("more").hidden = entries.length <= shownEntries;
}

function renderOverview(now) {
  const o = buildOverview(entries, prefs.range, now);
  renderFigures($("figures"), o);
  $("compare").textContent = compareText(o, prefs.range);
  renderChart($("chart"), o, prefs.range, now);
  for (const b of $("ranges").children) b.setAttribute("aria-pressed", String(b.dataset.range === prefs.range));
}

function render({ fresh = false } = {}) {
  const now = new Date();
  renderedDay = dayKey(now);
  const today = entries.filter((e) => dayKey(new Date(e.t)) === renderedDay);
  const ml = today.reduce((s, e) => s + e.ml, 0);
  const line = today.length ? `Heute ${beers(today.length)} (${litres(ml)})` : "Heute noch kein Bier";
  $("today-line").textContent = line;
  drawMat($("mat"), { count: today.length, label: `Bierdeckel: ${line}`, fresh });
  renderOverview(now);
  renderHistory(now);
  $("storage-notice").hidden = storageWorks;
}

// ---------- Eintragen ----------

function selectedMl() {
  const value = document.querySelector("input[name=size]:checked").value;
  return value === "other" ? parseLitres($("other-size").value) : Number(value);
}

function syncSizeField() {
  $("other-size-field").hidden = document.querySelector("input[name=size]:checked").value !== "other";
  $("size-error").textContent = "";
}

function initSizes() {
  const preset = document.querySelector(`input[name=size][value="${prefs.ml}"]`);
  (preset ?? document.querySelector("input[name=size][value=other]")).checked = true;
  if (!preset) $("other-size").value = number.format(prefs.ml / 1000);
  syncSizeField();
}

const SIZE_ERROR = "Bitte eine Menge zwischen 0,05 und 5 Litern eingeben.";

$("sizes").addEventListener("change", () => {
  syncSizeField();
  if (!$("other-size-field").hidden) $("other-size").focus();
});

$("add").addEventListener("click", () => {
  const ml = selectedMl();
  if (ml === null) {
    $("size-error").textContent = SIZE_ERROR;
    $("other-size").focus();
    return;
  }
  $("size-error").textContent = "";
  savePrefs({ ml });
  const entry = { id: newId(), t: Date.now(), ml, sort: "" };
  const first = entries.length === 0;
  change((list) => [...list, entry]);
  render({ fresh: true });
  // Bittet den Browser, die Daten nicht bei Speichermangel zu löschen.
  if (first) navigator.storage?.persist?.().catch(() => {});
  toast(`${litres(ml)} eingetragen`, [
    ["Rückgängig", () => { change((list) => list.filter((e) => e.id !== entry.id)); render(); }],
    ["Sorte", () => openEntry(entry, "entry-sort")],
  ]);
});

let toastTimer;
function toast(text, actions = []) {
  clearTimeout(toastTimer);
  const hide = () => { $("toast").hidden = true; };
  $("toast").replaceChildren(el("span", { textContent: text }), ...actions.map(([label, run]) => {
    const b = el("button", { type: "button", textContent: label });
    b.addEventListener("click", () => { hide(); run(); });
    return b;
  }));
  $("toast").hidden = false;
  toastTimer = setTimeout(hide, 8000);
}

// ---------- Dialog: nachtragen und ändern ----------

let editing = null;

function openEntry(entry, focusId) {
  editing = entry;
  const now = new Date();
  $("entry-title").textContent = entry ? "Bier ändern" : "Bier nachtragen";
  $("entry-time").value = toInputValue(entry ? new Date(entry.t) : now);
  $("entry-time").max = toInputValue(now);
  $("entry-size").value = number.format((entry?.ml ?? selectedMl() ?? prefs.ml) / 1000);
  $("entry-sort").value = entry?.sort ?? "";
  $("entry-error").textContent = "";
  $("entry-delete").hidden = !entry;
  $("sorts").replaceChildren(...[...new Set(entries.map((e) => e.sort).filter(Boolean))].map((value) => el("option", { value })));
  $("toast").hidden = true;
  $("entry-dialog").showModal();
  if (focusId) $(focusId).focus();
}

$("add-past").addEventListener("click", () => openEntry(null));

$("entry-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const fail = (text, id) => { $("entry-error").textContent = text; $(id).focus(); };
  const input = $("entry-time").value;
  // Unveränderte Uhrzeit behalten: Das Feld kennt keine Sekunden, der Eintrag schon.
  const t = editing && input === toInputValue(new Date(editing.t)) ? editing.t : new Date(input).getTime();
  if (Number.isNaN(t)) return fail("Bitte Datum und Uhrzeit angeben.", "entry-time");
  if (t > Date.now()) return fail("Der Zeitpunkt liegt in der Zukunft.", "entry-time");
  const ml = parseLitres($("entry-size").value);
  if (ml === null) return fail(SIZE_ERROR, "entry-size");

  const entry = { id: editing?.id ?? newId(), t, ml, sort: $("entry-sort").value.trim() };
  change((list) => [...list.filter((e) => e.id !== entry.id), entry]);
  $("entry-dialog").close();
  render();
  toast(editing ? "Änderung gespeichert" : `${litres(ml)} nachgetragen`);
});

$("entry-delete").addEventListener("click", () => {
  const removed = editing;
  change((list) => list.filter((e) => e.id !== removed.id));
  $("entry-dialog").close();
  render();
  toast("Eintrag gelöscht", [["Rückgängig", () => { change((list) => mergeEntries(list, [removed])); render(); }]]);
});

for (const dialog of document.querySelectorAll("dialog")) {
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
}

$("ranges").addEventListener("click", (e) => {
  const { range } = e.target.dataset;
  if (!range) return;
  savePrefs({ range });
  renderOverview(new Date());
});

$("more").addEventListener("click", () => {
  shownEntries += PAGE_SIZE * 2;
  renderHistory(new Date());
});

// ---------- Teilen ----------

const appUrl = () => location.origin + location.pathname.replace(/index\.html$/, "");

async function share(url, text) {
  $("share-url").hidden = true;
  $("share-status").textContent = "";
  if (navigator.share) {
    try {
      await navigator.share({ title: "Biertracker", text, url });
      return;
    } catch (err) {
      if (err.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    $("share-status").textContent = "Link kopiert. Jetzt nur noch einfügen und abschicken.";
  } catch {
    $("share-status").textContent = "Bitte diesen Link kopieren:";
    $("share-url").value = url;
    $("share-url").hidden = false;
    $("share-url").select();
  }
  $("share-status").scrollIntoView({ block: "nearest" });
}

$("open-share").addEventListener("click", () => {
  $("share-url").hidden = true;
  $("share-status").textContent = "";
  $("share-name").value = prefs.name;
  $("share-dialog").showModal();
});
$("share-app").addEventListener("click", () => share(appUrl(), "Zähl deine Biere mit dem Biertracker:"));
$("share-stats").addEventListener("click", () => {
  const name = $("share-name").value.trim();
  savePrefs({ name });
  share(appUrl() + HASH + encodeSnapshot(entries, name, new Date()), "Mein Stand im Biertracker:");
});

function renderShared(s) {
  const today = new Date();
  $("shared-line").textContent = `${s.name || "Jemand"}: ${beers(s.week.count)} in 7 Tagen`;
  $("shared-date").textContent = `Stand vom ${fmtDate(s.date)}`;
  drawMat($("shared-mat"), { count: s.week.count, label: `Bierdeckel: ${beers(s.week.count)} in 7 Tagen` });
  renderFigures($("shared-figures"), s.month);
  renderChart($("shared-chart"), s.month, "30", today);
}

$("go-own").addEventListener("click", () => {
  history.pushState(null, "", location.pathname + location.search);
  route();
  scrollTo(0, 0);
});

// ---------- Sicherung ----------

$("export").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({ app: "biertracker", version: 1, entries }, null, 1)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  el("a", { href: url, download: `biertracker-${dayKey(new Date())}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});

$("import").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  try {
    const incoming = parseEntries(await file.text());
    const before = readEntries().length;
    change((list) => mergeEntries(list, incoming));
    render();
    const added = entries.length - before;
    toast(added ? `${beers(added)} aus der Sicherung übernommen` : "Alles aus der Sicherung war schon da");
  } catch {
    toast("Diese Datei ist keine Biertracker-Sicherung");
  }
});

// ---------- Start ----------

function route() {
  const code = location.hash.startsWith(HASH) ? location.hash.slice(HASH.length) : null;
  const snapshot = code === null ? null : decodeSnapshot(code);
  $("shared").hidden = !snapshot;
  $("own").hidden = Boolean(snapshot);
  $("open-share").hidden = Boolean(snapshot);
  $("toast").hidden = true;
  if (snapshot) renderShared(snapshot);
  else {
    render();
    if (code !== null) toast("Der geteilte Link ist unvollständig oder beschädigt");
  }
}

loadPrefs();
entries = readEntries().sort((a, b) => b.t - a.t);
initSizes();
route();
addEventListener("hashchange", route);
addEventListener("popstate", route);

// Änderungen aus einem zweiten Tab übernehmen.
addEventListener("storage", (e) => {
  if (e.key !== KEY) return;
  entries = readEntries().sort((a, b) => b.t - a.t);
  render();
});

// Nach Mitternacht neu zeichnen, falls die Seite offen geblieben ist.
const refreshOnNewDay = () => { if (!$("own").hidden && dayKey(startOfDay(new Date())) !== renderedDay) render(); };
document.addEventListener("visibilitychange", refreshOnNewDay);
setInterval(refreshOnNewDay, 60000);

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("sw.js").catch(() => { /* ohne Offline-Betrieb geht es auch */ });
}
