import { INVITE_HASH, initAccount, onNewDay, openInvite, publish } from "./account.js?v=5";
import {
  addDays, axisTicks, buildOverview, dayKey, decodeSnapshot, encodeSnapshot, KINDS, mergeEntries, ML_PER, parseAmount,
  parseEntries, readInvite, startOfDay, sumEntries, toInputValue,
} from "./logic.js?v=5";
import { drawMat } from "./mat.js?v=5";
import { change, ENTRIES_KEY, isRemote, loadLocal, loadPrefs, prefs, savePrefs, state } from "./store.js?v=5";
import {
  $, amount, appUrl, el, exact, hideToast, kindOf, listParts, plural, present, segments, shareLink, swatch, toast, totalText,
} from "./ui.js?v=5";

const HASH = "#stand=";
const PAGE_SIZE = 20;

// ---------- Datumstexte ----------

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

const oneDecimal = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });

function dayName(d, now) {
  const key = dayKey(d);
  if (key === dayKey(now)) return "Heute";
  if (key === dayKey(addDays(now, -1))) return "Gestern";
  return d.getFullYear() === now.getFullYear() ? fmtDay(d) : fmtDayYear(d);
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

// ---------- Übersicht zeichnen ----------

function renderFigures(target, o) {
  const kinds = present(o.parts);
  const only = kinds.length === 1 ? kinds[0].kind : { one: "Getränk", many: "Getränke" };
  const items = [
    [String(o.count), o.count === 1 ? only.one : only.many],
    [oneDecimal.format(o.ml / 1000), "Liter"],
  ];
  if (o.trackedDays > 0) items.push([String(o.freeDays), `${o.freeDays === 1 ? "Tag" : "Tage"} ohne Alkohol`]);
  target.replaceChildren(...items.map(([value, label]) => el("div", {}, el("dt", { textContent: label }), el("dd", { textContent: value }))));
}

/** Aufschlüsselung nach Art, zugleich Legende des Diagramms. Bei nur einer Art unnötig. */
function renderLegend(target, o) {
  const kinds = present(o.parts);
  target.replaceChildren(...(kinds.length < 2 ? [] : kinds.map((p) =>
    el("li", {}, swatch(p.kind), el("span", { textContent: p.kind.label }), el("b", { textContent: p.count }), el("small", { textContent: amount(p.ml) })))));
}

function compareText(o, range) {
  if (o.prevCount === null) return "";
  const before = range === "12" ? "im gleichen Zeitraum davor" : `in den ${range} Tagen davor`;
  const diff = o.count - o.prevCount;
  if (diff === 0) return `Genauso viele wie ${before}.`;
  return `${Math.abs(diff)} ${diff > 0 ? "mehr" : "weniger"} als ${before} (${o.prevCount}).`;
}

function renderChart(target, o, range, now) {
  const { buckets } = o;
  const last = buckets.length - 1;
  const max = Math.max(...buckets.map((b) => b.count));
  const ticks = axisTicks(max);
  const top = ticks.at(-1);
  const isToday = (b) => dayKey(b.start) === dayKey(now);
  const longName = (b) => (range === "12" ? fmtMonth(b.start) : dayName(b.start, now));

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
      const stack = el("div", { className: "stack" }, ...segments(b.parts));
      stack.style.height = `${(b.count / top) * 100}%`;
      col.append(stack);
    }
    if (i === labelled) {
      const value = el("b", { textContent: b.count });
      value.style.bottom = `${(b.count / top) * 100}%`;
      col.append(value);
    }
    const show = () => {
      const lines = present(b.parts).map((p) => `${plural(p.count, p.kind.one, p.kind.many)}, ${amount(p.ml)}`);
      tip.replaceChildren(el("strong", { textContent: longName(b) }),
        ...(lines.length ? lines : ["nichts eingetragen"]).map((textContent) => el("p", { textContent })));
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
  plot.setAttribute("aria-label", `Getränke pro ${range === "12" ? "Monat" : "Tag"}, nach Art gestapelt. Die Zahlen stehen in der Tabelle darunter.`);
  axis.setAttribute("aria-hidden", "true");

  const head = el("tr", {},
    el("th", { textContent: range === "12" ? "Monat" : "Tag", scope: "col" }),
    el("th", { textContent: "Getränke", scope: "col", className: "what" }),
    el("th", { textContent: "Menge", scope: "col" }));
  const rows = buckets.toReversed().map((b) =>
    el("tr", {}, el("th", { textContent: longName(b), scope: "row" }), el("td", { textContent: listParts(b.parts) || "keine", className: "what" }), el("td", { textContent: b.count ? amount(b.ml) : "" })));
  const details = el("details", { open: target.querySelector("details")?.open ?? false },
    el("summary", { textContent: "Als Tabelle anzeigen" }),
    el("table", {}, el("thead", {}, head), el("tbody", {}, ...rows)));

  target.replaceChildren(chart, details);
}

// ---------- Eigene Ansicht ----------

let shownEntries = PAGE_SIZE;
let renderedDay = "";

function renderHistory(now) {
  const list = state.entries.slice(0, shownEntries);
  const byDay = new Map();
  for (const e of state.entries) {
    const key = dayKey(new Date(e.t));
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(e);
  }
  const nodes = [];
  let key = "";
  for (const e of list) {
    const d = new Date(e.t);
    if (dayKey(d) !== key) {
      key = dayKey(d);
      nodes.push(el("h3", {}, dayName(d, now), el("span", { textContent: listParts(sumEntries(byDay.get(key)).parts) })), el("ul"));
    }
    const kind = kindOf(e.kind);
    const edit = el("button", { type: "button", textContent: "Ändern" });
    edit.setAttribute("aria-label", `${kind.label} von ${fmtTime(d)} Uhr ändern`);
    edit.addEventListener("click", () => openEntry(e));
    nodes.at(-1).append(el("li", {},
      el("span", { textContent: fmtTime(d) }), swatch(kind),
      el("span", { className: "drink" }, kind.label, ...(e.sort ? [el("small", { textContent: e.sort })] : [])),
      el("span", { textContent: amount(e.ml) }), edit));
  }
  if (!nodes.length) nodes.push(el("p", { className: "empty", textContent: "Hier erscheinen deine Getränke, sobald du das erste einträgst." }));
  $("history").replaceChildren(...nodes);
  $("more").hidden = state.entries.length <= shownEntries;
}

function renderOverview(now) {
  const o = buildOverview(state.entries, prefs.range, now);
  renderFigures($("figures"), o);
  $("compare").textContent = compareText(o, prefs.range);
  renderLegend($("legend"), o);
  renderChart($("chart"), o, prefs.range, now);
  for (const b of $("ranges").children) b.setAttribute("aria-pressed", String(b.dataset.range === prefs.range));
}

function render({ fresh } = {}) {
  publish();
  const now = new Date();
  renderedDay = dayKey(now);
  const today = sumEntries(state.entries.filter((e) => dayKey(new Date(e.t)) === renderedDay));
  const mixed = present(today.parts).length > 1;
  const line = today.count ? `Heute ${totalText(today)}` : "Heute noch nichts";
  $("today-line").textContent = line;
  $("today-detail").textContent = state.connecting ? "Einträge aus deinem Konto werden geladen …"
    : !today.count ? "Wähle dein Getränk und trag es ein." : mixed ? listParts(today.parts) : `Zusammen ${amount(today.ml)}`;
  drawMat($("mat"), { parts: today.parts, kinds: KINDS, label: `Bierdeckel: ${line}`, fresh: KINDS.findIndex((k) => k.id === fresh) });
  renderOverview(now);
  renderHistory(now);
  $("storage-notice").hidden = state.storageWorks;
}

// ---------- Eintragen ----------

const kind = () => kindOf(prefs.kind);
const preferredMl = (k) => prefs.sizes[k.id] ?? k.usual;
const inUnit = (ml, unit) => exact.format(ml / ML_PER[unit]);
const unitLabel = (unit) => `Menge in ${unit === "l" ? "Litern" : unit}`;
const sizeError = (unit) => `Bitte eine Menge zwischen ${unit === "l" ? "0,01 und 5 Litern" : "1 und 500 cl"} eingeben.`;

function radio(name, value, text, checked) {
  return el("label", {}, el("input", { type: "radio", name, value, checked }), el("span", { textContent: text }));
}

const chosenSize = () => document.querySelector("input[name=size]:checked").value;
const selectedMl = () => (chosenSize() === "other" ? parseAmount($("other-size").value, kind().unit) : Number(chosenSize()));

function syncSizeField() {
  $("other-size-field").hidden = chosenSize() !== "other";
  $("size-error").textContent = "";
}

/** Größen, Beschriftung und Knopf passend zum gewählten Getränk aufbauen. */
function renderSizes() {
  const k = kind();
  const ml = preferredMl(k);
  const preset = k.sizes.includes(ml);
  $("sizes").replaceChildren(
    ...k.sizes.map((size) => radio("size", size, amount(size), size === ml)), radio("size", "other", "Andere", !preset));
  $("other-size").value = preset ? "" : inUnit(ml, k.unit);
  $("other-size").placeholder = k.unit === "l" ? "z. B. 0,4" : "z. B. 3";
  $("other-size-label").textContent = unitLabel(k.unit);
  $("add").textContent = `${k.one} eintragen`;
  syncSizeField();
}

$("kinds").addEventListener("change", (e) => {
  savePrefs({ kind: e.target.value });
  renderSizes();
});

$("sizes").addEventListener("change", () => {
  syncSizeField();
  if (!$("other-size-field").hidden) $("other-size").focus();
});

$("add").addEventListener("click", () => {
  const k = kind();
  const ml = selectedMl();
  if (ml === null) {
    $("size-error").textContent = sizeError(k.unit);
    $("other-size").focus();
    return;
  }
  $("size-error").textContent = "";
  savePrefs({ sizes: { ...prefs.sizes, [k.id]: ml } });
  const entry = { id: newId(), t: Date.now(), kind: k.id, ml, sort: "" };
  const first = state.entries.length === 0;
  change((list) => [...list, entry]);
  render({ fresh: k.id });
  // Bittet den Browser, die Daten nicht bei Speichermangel zu löschen.
  if (first) navigator.storage?.persist?.().catch(() => {});
  toast(`${amount(ml)} eingetragen`, [
    ["Rückgängig", () => { change((list) => list.filter((e) => e.id !== entry.id)); render(); }],
    ["Sorte", () => openEntry(entry, "entry-sort")],
  ]);
});

// ---------- Dialog: nachtragen und ändern ----------

let editing = null;
let entryUnit = "l";

/** Beschriftung, Beispiel und Sortenvorschläge an die Art im Dialog anpassen. */
function syncEntryKind() {
  const k = kindOf($("entry-kind").value);
  entryUnit = k.unit;
  $("entry-size-label").textContent = unitLabel(k.unit);
  $("entry-sort").placeholder = k.hint;
  const sorts = new Set(state.entries.filter((e) => e.kind === k.id && e.sort).map((e) => e.sort));
  $("sorts").replaceChildren(...[...sorts].map((value) => el("option", { value })));
}

function openEntry(entry, focusId) {
  editing = entry;
  const now = new Date();
  $("entry-title").textContent = entry ? "Getränk ändern" : "Getränk nachtragen";
  $("entry-time").value = toInputValue(entry ? new Date(entry.t) : now);
  $("entry-time").max = toInputValue(now);
  $("entry-kind").value = entry?.kind ?? prefs.kind;
  syncEntryKind();
  $("entry-size").value = inUnit(entry?.ml ?? selectedMl() ?? preferredMl(kind()), entryUnit);
  $("entry-sort").value = entry?.sort ?? "";
  $("entry-error").textContent = "";
  $("entry-delete").hidden = !entry;
  hideToast();
  $("entry-dialog").showModal();
  if (focusId) $(focusId).focus();
}

$("entry-kind").addEventListener("change", () => {
  // Beim Ändern bleibt die Menge erhalten und wird nur umgerechnet; beim Nachtragen gilt die übliche Größe der neuen Art.
  const ml = editing ? parseAmount($("entry-size").value, entryUnit) : preferredMl(kindOf($("entry-kind").value));
  syncEntryKind();
  if (ml !== null) $("entry-size").value = inUnit(ml, entryUnit);
});

$("add-past").addEventListener("click", () => openEntry(null));

$("entry-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const fail = (text, id) => { $("entry-error").textContent = text; $(id).focus(); };
  const input = $("entry-time").value;
  // Unveränderte Uhrzeit behalten: Das Feld kennt keine Sekunden, der Eintrag schon.
  const t = editing && input === toInputValue(new Date(editing.t)) ? editing.t : new Date(input).getTime();
  if (Number.isNaN(t)) return fail("Bitte Datum und Uhrzeit angeben.", "entry-time");
  if (t > Date.now()) return fail("Der Zeitpunkt liegt in der Zukunft.", "entry-time");
  const ml = parseAmount($("entry-size").value, entryUnit);
  if (ml === null) return fail(sizeError(entryUnit), "entry-size");

  const entry = { id: editing?.id ?? newId(), t, kind: $("entry-kind").value, ml, sort: $("entry-sort").value.trim() };
  change((list) => [...list.filter((e) => e.id !== entry.id), entry]);
  $("entry-dialog").close();
  render();
  toast(editing ? "Änderung gespeichert" : `${amount(ml)} nachgetragen`);
});

$("entry-delete").addEventListener("click", () => {
  const removed = editing;
  change((list) => list.filter((e) => e.id !== removed.id));
  $("entry-dialog").close();
  render();
  toast("Eintrag gelöscht", [["Rückgängig", () => { change((list) => mergeEntries(list, [removed])); render(); }]]);
});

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

$("open-share").addEventListener("click", () => {
  $("share-url").hidden = true;
  $("share-status").textContent = "";
  $("share-name").value = prefs.name;
  $("share-dialog").showModal();
});
const share = (url, text) => shareLink(url, text, $("share-status"), $("share-url"));
$("share-app").addEventListener("click", () => share(appUrl(), "Zähl deine Getränke mit dem Biertracker:"));
$("share-stats").addEventListener("click", () => {
  const name = $("share-name").value.trim();
  savePrefs({ name });
  share(appUrl() + HASH + encodeSnapshot(state.entries, name, new Date()), "Mein Stand im Biertracker:");
});

function renderShared(s) {
  const today = new Date();
  $("shared-line").textContent = `${s.name || "Jemand"}: ${totalText(s.week)} in 7 Tagen`;
  const detail = present(s.week.parts).length > 1 ? `${listParts(s.week.parts)}. ` : "";
  $("shared-detail").textContent = `${detail}Stand vom ${fmtDate(s.date)}`;
  drawMat($("shared-mat"), { parts: s.week.parts, kinds: KINDS, label: `Bierdeckel: ${totalText(s.week)} in 7 Tagen` });
  renderFigures($("shared-figures"), s.month);
  renderLegend($("shared-legend"), s.month);
  renderChart($("shared-chart"), s.month, "30", today);
}

$("go-own").addEventListener("click", () => {
  history.pushState(null, "", location.pathname + location.search);
  route();
  scrollTo(0, 0);
});

// ---------- Sicherung ----------

$("export").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({ app: "biertracker", version: 2, entries: state.entries }, null, 1)], { type: "application/json" });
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
    let before = 0;
    change((list) => {
      before = list.length;
      return mergeEntries(list, incoming);
    });
    render();
    const added = state.entries.length - before;
    toast(added ? `${plural(added, "Eintrag", "Einträge")} aus der Sicherung übernommen` : "Alles aus der Sicherung war schon da");
  } catch {
    toast("Diese Datei ist keine Biertracker-Sicherung");
  }
});

// ---------- Start ----------

function route() {
  if (location.hash.startsWith(INVITE_HASH)) {
    const invite = readInvite(location.hash);
    history.replaceState(null, "", location.pathname + location.search); // beim Neuladen nicht noch einmal fragen
    route();
    if (invite) openInvite(invite);
    else toast("Der Einladungslink ist unvollständig");
    return;
  }
  const code = location.hash.startsWith(HASH) ? location.hash.slice(HASH.length) : null;
  const snapshot = code === null ? null : decodeSnapshot(code);
  $("shared").hidden = !snapshot;
  $("own").hidden = Boolean(snapshot);
  $("header-buttons").hidden = Boolean(snapshot);
  hideToast();
  if (snapshot) renderShared(snapshot);
  else {
    render();
    if (code !== null) toast("Der geteilte Link ist unvollständig oder beschädigt");
  }
}

loadPrefs();
loadLocal();
$("kinds").replaceChildren(...KINDS.map((k) => radio("kind", k.id, k.label, k.id === prefs.kind)));
$("entry-kind").replaceChildren(...KINDS.map((k) => el("option", { value: k.id, textContent: k.label })));
renderSizes();
initAccount(render);
route();
addEventListener("hashchange", route);
addEventListener("popstate", route);

// Änderungen aus einem zweiten Tab übernehmen.
addEventListener("storage", (e) => {
  if (e.key !== ENTRIES_KEY || isRemote()) return;
  loadLocal();
  render();
});

// Nach Mitternacht neu zeichnen, falls die Seite offen geblieben ist.
function refreshOnNewDay() {
  if ($("own").hidden || dayKey(startOfDay(new Date())) === renderedDay) return;
  render();
  onNewDay();
}
document.addEventListener("visibilitychange", refreshOnNewDay);
setInterval(refreshOnNewDay, 60000);

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("sw.js").catch(() => { /* ohne Offline-Betrieb geht es auch */ });
}
