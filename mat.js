// Zeichnet den Bierdeckel mit Strichliste (Fünferblöcke) als SVG.

const NS = "http://www.w3.org/2000/svg";
const MAX_STROKES = 60;

function svg(tag, attrs, parent) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  parent?.append(node);
  return node;
}

// Kleine, aber für jeden Strich gleichbleibende Unregelmäßigkeit, damit es handgezogen wirkt.
const wobble = (i, salt, size) => ((Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453) % 1) * size;

function stroke(i, seed, attrs, parent) {
  const w = (salt, size) => wobble(seed, salt, size);
  const d = i < 4
    ? `M${i * 15 + w(1, 2)} ${w(2, 4)} q${1.5 + w(3, 2)} 26 ${w(4, 3)} ${56 + w(5, 4)}`
    : `M${-9 + w(1, 2)} ${44 + w(2, 4)} Q22 ${30 + w(3, 4)} ${55 + w(4, 3)} ${9 + w(5, 4)}`;
  svg("path", { d, pathLength: 1, ...attrs }, parent);
}

const GAP = 33;
const ROW = 76;
const blockWidth = (b) => (Math.min(b.count, 4) - 1) * 15; // der Querstrich steht links und rechts gleich weit über

/** Verteilt die Blöcke so auf Zeilen, dass sie möglichst groß in den Innenkreis passen. */
function layout(blocks) {
  let best;
  for (let perRow = blocks.length; perRow > 0; perRow--) {
    const rows = [];
    for (let i = 0; i < blocks.length; i += perRow) rows.push(blocks.slice(i, i + perRow));
    const widths = rows.map((row) => row.reduce((sum, b) => sum + blockWidth(b) + GAP, -GAP));
    const height = rows.length * ROW - 20;
    const scale = Math.min(1.7, 192 / Math.hypot(Math.max(...widths) + 18, height));
    if (!best || scale > best.scale) best = { rows, widths, height, scale };
  }
  return best;
}

/**
 * parts: Anzahl je Art in der Reihenfolge von `kinds`.
 * fresh: Index der Art, deren letzter Strich gerade dazugekommen ist und gezeichnet werden soll.
 */
export function drawMat(container, { parts, kinds, label, fresh = -1 }) {
  const count = parts.reduce((s, p) => s + p.count, 0);
  const root = svg("svg", { viewBox: "0 0 320 326", role: "img", "aria-label": label });
  svg("circle", { cx: 160, cy: 165, r: 156, fill: "var(--card-edge)" }, root);
  svg("circle", { cx: 160, cy: 160, r: 156, fill: "var(--card)" }, root);
  svg("circle", { cx: 160, cy: 160, r: 146, fill: "none", stroke: "#12479b", "stroke-width": 3 }, root);
  svg("circle", { cx: 160, cy: 160, r: 112, fill: "none", stroke: "#12479b", "stroke-width": 1.5 }, root);

  // Umlaufender Aufdruck: oben und unten je ein eigener Bogen, damit beide lesbar stehen.
  const id = `${container.id}-arc`;
  svg("path", { id: `${id}-top`, d: "M39 160 A121 121 0 0 1 281 160", fill: "none" }, root);
  svg("path", { id: `${id}-bottom`, d: "M23 160 A137 137 0 0 0 297 160", fill: "none" }, root);
  for (const [side, words] of [["top", "Zum Wohl"], ["bottom", "Prost"]]) {
    const text = svg("text", { "text-anchor": "middle", "font-family": "Passion One, Barlow, sans-serif", "font-size": 24, "letter-spacing": 2, fill: "#12479b" }, root);
    svg("textPath", { href: `#${id}-${side}`, startOffset: "50%" }, text).textContent = words;
  }
  for (const x of [26, 294]) svg("path", { d: `M${x} 151 l7 9 l-7 9 l-7 -9 z`, fill: "#12479b" }, root);

  if (count > MAX_STROKES) {
    svg("text", { x: 160, y: 192, "text-anchor": "middle", "font-family": "Passion One, Barlow, sans-serif", "font-size": 100, fill: "var(--pencil)" }, root).textContent = count;
  } else if (count > 0) {
    const blocks = parts.flatMap((p, kind) =>
      Array.from({ length: Math.ceil(p.count / 5) }, (_, i) => ({ kind, from: i * 5, count: Math.min(5, p.count - i * 5) })));
    const { rows, widths, height, scale } = layout(blocks);
    const g = svg("g", { fill: "none", "stroke-width": 4.5, "stroke-linecap": "round" }, root);
    rows.forEach((row, r) => {
      let x = -widths[r] / 2;
      const y = r * ROW - height / 2;
      for (const b of row) {
        const block = svg("g", { transform: `translate(${160 + x * scale} ${160 + y * scale}) scale(${scale})`, class: `on-mat ${kinds[b.kind].id}` }, g);
        for (let i = 0; i < b.count; i++) {
          const isFresh = b.kind === fresh && b.from + i === parts[b.kind].count - 1;
          stroke(i, b.from + i + 1 + b.kind * 100, isFresh ? { class: "fresh" } : {}, block);
        }
        x += blockWidth(b) + GAP;
      }
    });
  }
  container.replaceChildren(root);
}
