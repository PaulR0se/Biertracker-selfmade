// Gemeinsame Bausteine der Oberfläche: Elemente, Texte, Hinweise, Links teilen.

import { KINDS } from "./logic.js?v=4";

export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export const number = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
export const exact = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 3 });
export const amount = (ml) => (ml < 100 ? `${number.format(ml / 10)} cl` : `${(ml < 1000 ? exact : number).format(ml / 1000)} l`);
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export const kindOf = (id) => KINDS.find((k) => k.id === id);
export const present = (parts) => parts.flatMap((p, i) => (p.count ? [{ kind: KINDS[i], ...p }] : []));
export const listParts = (parts) => present(parts).map((p) => plural(p.count, p.kind.one, p.kind.many)).join(", ");
/** „3 Biere“, wenn es nur eine Art gibt, sonst „5 Getränke“. */
export const totalText = (o) => (present(o.parts).length === 1 ? listParts(o.parts) : plural(o.count, "Getränk", "Getränke"));
export const swatch = (kind) => el("span", { className: `swatch ${kind.id}` });

/** Farbige Abschnitte je Art, im Verhältnis ihrer Anzahl. */
export const segments = (parts) => present(parts).map((p) => {
  const segment = el("i", { className: p.kind.id });
  segment.style.flexGrow = p.count;
  return segment;
});

let toastTimer;
export function hideToast() { $("toast").hidden = true; }
export function toast(text, actions = []) {
  clearTimeout(toastTimer);
  $("toast").replaceChildren(el("span", { textContent: text }), ...actions.map(([label, run]) => {
    const b = el("button", { type: "button", textContent: label });
    b.addEventListener("click", () => { hideToast(); run(); });
    return b;
  }));
  $("toast").hidden = false;
  toastTimer = setTimeout(hideToast, actions.length ? 8000 : 4000);
}

export const appUrl = () => location.origin + location.pathname.replace(/index\.html$/, "");

/**
 * Teilt einen Link über das Teilen-Menü des Geräts, sonst über die Zwischenablage, sonst zum Abschreiben.
 * status und field sind die Elemente, in denen das Ergebnis erscheint.
 */
export async function shareLink(url, text, status, field) {
  field.hidden = true;
  status.textContent = "";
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
    status.textContent = "Link kopiert. Jetzt nur noch einfügen und abschicken.";
  } catch {
    status.textContent = "Bitte diesen Link kopieren:";
    field.value = url;
    field.hidden = false;
    field.select();
  }
  status.scrollIntoView({ block: "nearest" });
}

for (const dialog of document.querySelectorAll("dialog")) {
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
}
