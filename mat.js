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

function stroke(i, count, parent, fresh) {
  const pos = i % 5;
  const w = (salt, size) => wobble(i + 1, salt, size);
  const d = pos < 4
    ? `M${pos * 15 + w(1, 2)} ${w(2, 4)} q${1.5 + w(3, 2)} 26 ${w(4, 3)} ${56 + w(5, 4)}`
    : `M${-9 + w(1, 2)} ${44 + w(2, 4)} Q22 ${30 + w(3, 4)} ${55 + w(4, 3)} ${9 + w(5, 4)}`;
  svg("path", { d, pathLength: 1, ...(fresh && i === count - 1 ? { class: "fresh" } : {}) }, parent);
}

export function drawMat(container, { count, label, fresh = false }) {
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
    const groups = Math.ceil(count / 5);
    const perRow = groups <= 3 ? Math.min(groups, 2) : groups <= 6 ? 2 : groups <= 9 ? 3 : 4;
    const rows = Math.ceil(groups / perRow);
    const cell = { w: 78, h: 76 };
    const widthOf = (n) => (Math.min(n, 4) - 1) * 15; // der Querstrich steht links und rechts gleich weit über
    // In den inneren Kreis (r = 112) einpassen; einzelne Blöcke nicht übergroß zeichnen.
    const blockW = perRow * cell.w - 8;
    const blockH = rows * cell.h - 20;
    const scale = Math.min(1.7, 192 / Math.hypot(blockW, blockH));
    const g = svg("g", { fill: "none", stroke: "var(--pencil)", "stroke-width": 4.5, "stroke-linecap": "round" }, root);
    for (let r = 0; r < rows; r++) {
      const inRow = Math.min(count - r * perRow * 5, perRow * 5);
      const fullCells = Math.ceil(inRow / 5) - 1;
      const rowW = fullCells * cell.w + widthOf(inRow - fullCells * 5);
      for (let c = 0; c <= fullCells; c++) {
        const x = 160 + (c * cell.w - rowW / 2) * scale;
        const y = 160 + (r * cell.h - blockH / 2) * scale;
        const block = svg("g", { transform: `translate(${x} ${y}) scale(${scale})` }, g);
        const from = (r * perRow + c) * 5;
        for (let i = from; i < Math.min(from + 5, count); i++) stroke(i, count, block, fresh);
      }
    }
  }
  container.replaceChildren(root);
}
