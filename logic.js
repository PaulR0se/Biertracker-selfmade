// Reine Rechenlogik ohne DOM-Zugriff, damit sie sich mit `npm test` prüfen lässt.
// Ein Eintrag sieht so aus: { id: string, t: Zeitpunkt in ms, kind: Getränkeart, ml: Menge, sort: Sorte }

export const MIN_ML = 10;
export const MAX_ML = 5000;

// Die Reihenfolge steckt in geteilten Links: neue Arten nur hinten anfügen, nie umsortieren.
export const KINDS = [
  { id: "bier", label: "Bier", one: "Bier", many: "Biere", unit: "l", sizes: [330, 500, 1000], usual: 500, hint: "z. B. Helles" },
  { id: "wein", label: "Wein", one: "Glas Wein", many: "Gläser Wein", unit: "l", sizes: [100, 200, 250], usual: 200, hint: "z. B. Riesling oder Sekt" },
  { id: "mix", label: "Mischgetränk", one: "Mischgetränk", many: "Mischgetränke", unit: "l", sizes: [200, 300, 400], usual: 300, hint: "z. B. Gin Tonic" },
  { id: "schnaps", label: "Schnaps", one: "Schnaps", many: "Schnäpse", unit: "cl", sizes: [20, 40], usual: 20, hint: "z. B. Obstler" },
];
const kindIndex = new Map(KINDS.map((k, i) => [k.id, i]));
const MAX_SORT = 60;
const MAX_NAME = 30;
const SNAPSHOT_DAYS = 30;

// ---------- Datum (immer lokale Zeit; über Date(y, m, d) auch bei Zeitumstellung korrekt) ----------

export const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);

const pad = (n) => String(n).padStart(2, "0");
export const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const toInputValue = (d) => `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

const daysBetween = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / 86400000);

// ---------- Einträge prüfen ----------

export function normalizeEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const t = Number(raw.t);
  const ml = Math.round(Number(raw.ml));
  if (!Number.isFinite(t) || t <= 0 || Number.isNaN(new Date(t).getTime())) return null;
  if (!Number.isFinite(ml) || ml < MIN_ML || ml > MAX_ML) return null;
  if (typeof raw.id !== "string" || !raw.id) return null;
  // Einträge aus der ersten Fassung haben keine Art; damals gab es nur Bier.
  const kind = raw.kind ?? "bier";
  if (!kindIndex.has(kind)) return null;
  const sort = typeof raw.sort === "string" ? raw.sort.trim().slice(0, MAX_SORT) : "";
  return { id: raw.id, t, kind, ml, sort };
}

/** Liest eine Liste von Einträgen. Wirft, wenn der Text kein passendes JSON ist. */
export function parseEntries(text) {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data?.entries;
  if (!Array.isArray(list)) throw new Error("Keine Eintragsliste gefunden");
  return list.map(normalizeEntry).filter(Boolean);
}

/** Führt zwei Listen zusammen; bei gleicher id gewinnt der vorhandene Eintrag. */
export function mergeEntries(existing, incoming) {
  const byId = new Map(incoming.map((e) => [e.id, e]));
  for (const e of existing) byId.set(e.id, e);
  return [...byId.values()];
}

export const ML_PER = { l: 1000, cl: 10, ml: 1 };

/** Liest z. B. "0,5", "0.5 l" oder "4 cl". Ohne Einheit gilt `unit`. Liefert ml oder null. */
export function parseAmount(text, unit) {
  const m = /^(\d+[.,]?\d*|[.,]\d+)\s*(l|cl|ml)?$/i.exec(String(text).trim());
  if (!m) return null;
  const ml = Math.round(Number(m[1].replace(",", ".")) * ML_PER[m[2]?.toLowerCase() ?? unit]);
  return ml >= MIN_ML && ml <= MAX_ML ? ml : null;
}

// ---------- Übersicht ----------

const emptyBucket = (start) => ({ start, count: 0, ml: 0, parts: KINDS.map(() => ({ count: 0, ml: 0 })) });

function addTo(bucket, index, count, ml) {
  for (const target of [bucket, bucket.parts[index]]) {
    target.count += count;
    target.ml += ml;
  }
}

/** Summen insgesamt und je Art (`parts`, in der Reihenfolge von KINDS). */
export function sumEntries(entries) {
  const total = emptyBucket(null);
  for (const e of entries) addTo(total, kindIndex.get(e.kind), 1, e.ml);
  return total;
}

function sumBuckets(buckets) {
  const total = emptyBucket(buckets[0].start);
  for (const b of buckets) b.parts.forEach((p, i) => addTo(total, i, p.count, p.ml));
  return { count: total.count, ml: total.ml, parts: total.parts };
}

const RANGES = {
  7: { days: 7 },
  30: { days: 30 },
  12: { months: 12 },
};

/**
 * Fasst einen Zeitraum zusammen, der heute endet.
 * range: "7" | "30" (Tage) oder "12" (Monate)
 */
export function buildOverview(entries, range, now) {
  const { days, months } = RANGES[range];
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);

  const buckets = [];
  for (let i = (days ?? months) - 1; i >= 0; i--) {
    buckets.push(emptyBucket(days ? addDays(today, -i) : addMonths(today, -i)));
  }
  const start = buckets[0].start;
  const prevStart = days ? addDays(start, -days) : addMonths(start, -months);
  // Bei Monaten bis zum selben Tag im Vorjahr zählen, sonst wäre der Vergleich schief.
  const prevEnd = days ? start : new Date(tomorrow.getFullYear() - 1, tomorrow.getMonth(), tomorrow.getDate());

  let first = Infinity;
  let prevCount = 0;
  const drinkDays = new Set();
  for (const e of entries) {
    first = Math.min(first, e.t);
    if (e.t >= prevStart.getTime() && e.t < prevEnd.getTime()) prevCount++;
    if (e.t < start.getTime() || e.t >= tomorrow.getTime()) continue;
    let i = buckets.length - 1;
    while (e.t < buckets[i].start.getTime()) i--;
    addTo(buckets[i], kindIndex.get(e.kind), 1, e.ml);
    drinkDays.add(dayKey(new Date(e.t)));
  }

  // Tage vor dem allerersten Eintrag sind unbekannt und zählen nicht als Tage ohne Alkohol.
  const trackedFrom = first === Infinity ? null : new Date(Math.max(start.getTime(), startOfDay(new Date(first)).getTime()));
  const trackedDays = trackedFrom && trackedFrom < tomorrow ? daysBetween(trackedFrom, tomorrow) : 0;

  return {
    buckets,
    ...sumBuckets(buckets),
    trackedDays,
    freeDays: trackedDays - drinkDays.size,
    // Nur vergleichen, wenn der Vergleichszeitraum vollständig erfasst ist.
    prevCount: first < addDays(prevStart, 1).getTime() ? prevCount : null,
  };
}

// ---------- Achse ----------

/** Glatte, ganzzahlige Achsenschritte: höchstens vier Abschnitte. */
export function axisTicks(max) {
  const top = Math.max(max, 2);
  let step = 1;
  for (let base = 1; top / step > 4; base *= 10) {
    step = [1, 2, 5, 10].map((f) => f * base).find((s) => top / s <= 4) ?? 10 * base;
  }
  const ticks = [];
  for (let v = 0; v < top + step; v += step) ticks.push(v);
  return ticks;
}

// ---------- „Mein Stand“ als Link ----------
// Die Daten stehen hinter dem # und werden deshalb nie an einen Server übertragen.

const toBase64Url = (text) => {
  const bin = Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join("");
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};
const fromBase64Url = (code) => {
  const bin = atob(code.replaceAll("-", "+").replaceAll("_", "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

/** Enthält nur Name, Datum und Tagessummen je Art für die letzten 30 Tage: keine Uhrzeiten, keine Sorten. */
export function encodeSnapshot(entries, name, now) {
  const o = buildOverview(entries, "30", now);
  const b = o.buckets.flatMap((x, i) =>
    x.parts.flatMap((p, kind) => (p.count ? [[SNAPSHOT_DAYS - 1 - i, kind, p.count, p.ml]] : [])));
  return toBase64Url(JSON.stringify({ v: 2, n: name.trim().slice(0, MAX_NAME), d: dayKey(now), k: o.trackedDays, b }));
}

/** Liefert { name, date, week, month } oder null, wenn der Link beschädigt ist. */
export function decodeSnapshot(code) {
  try {
    const raw = JSON.parse(fromBase64Url(code));
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.d);
    if (![1, 2].includes(raw.v) || !m || !Array.isArray(raw.b)) return null;
    const date = new Date(+m[1], +m[2] - 1, +m[3]);
    if (dayKey(date) !== raw.d) return null;

    const isCount = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
    if (!isCount(raw.k, SNAPSHOT_DAYS)) return null;
    const buckets = Array.from({ length: SNAPSHOT_DAYS }, (_, i) => emptyBucket(addDays(date, i - SNAPSHOT_DAYS + 1)));
    if (raw.b.length > SNAPSHOT_DAYS * KINDS.length) return null;
    for (const row of raw.b) {
      // Version 1 kannte nur Bier: [Tage zurück, Anzahl, ml]
      const [ago, kind, count, ml] = raw.v === 1 ? [row[0], 0, row[1], row[2]] : row;
      if (!isCount(ago, SNAPSHOT_DAYS - 1) || !isCount(kind, KINDS.length - 1)) return null;
      if (!isCount(count, 999) || !isCount(ml, 999 * MAX_ML)) return null;
      addTo(buckets[SNAPSHOT_DAYS - 1 - ago], kind, count, ml);
    }

    const sum = (list) => {
      const trackedDays = Math.min(raw.k, list.length);
      return {
        buckets: list,
        ...sumBuckets(list),
        trackedDays,
        freeDays: Math.max(0, trackedDays - list.filter((b) => b.count > 0).length),
        prevCount: null,
      };
    };
    const name = typeof raw.n === "string" ? raw.n.trim().slice(0, MAX_NAME) : "";
    return { name, date, week: sum(buckets.slice(-7)), month: sum(buckets) };
  } catch {
    return null;
  }
}
