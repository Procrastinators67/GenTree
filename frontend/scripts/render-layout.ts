/**
 * Render a family tree layout to an SVG so the result can be looked at.
 *
 * Usage: npx tsx scripts/render-layout.ts
 */
import { computeLayout, nodeWidthFor } from "../src/lib/layout";
import type { Marriage, Person, Relationship } from "../src/lib/types";

let nextId = 1;
function person(fullName: string, birthYear: number | null = null): Person {
  return {
    id: nextId++,
    full_name: fullName,
    nickname: "",
    gender: "U",
    birth_year: birthYear,
    death_year: null,
    birth_date: null,
    death_date: null,
    birth_precision: birthYear ? "year" : "unknown",
    death_precision: "unknown",
    birth_label: birthYear ? String(birthYear) : "",
    death_label: "",
    birthplace: "",
    residence: "",
    photo: null,
    bio: "",
    is_collapsed: false,
  };
}
function rel(parent: number, child: number): Relationship {
  return {
    id: nextId++,
    parent,
    child,
    type: "biological",
    start_year: null,
    end_year: null,
  };
}
function marriage(a: number, b: number): Marriage {
  return {
    id: nextId++,
    person_a: a,
    person_b: b,
    type: "marriage",
    start_year: null,
    end_year: null,
    place: "",
  };
}

// A family with long names, which is what exposed the layout bug.
const grandfather = person("Md. Akhtaruzzaman Mollah", 1900);
const grandmother = person("Menwarun Nassa", 1905);
const father = person("Md. Maniruzzaman Bera", 1930);
const mother = person("Rokeya Begum", 1935);
const uncle = person("Md. Abdul Karim", 1932);
const aunt = person("Sahera Khatun", 1938);
const child1 = person("Md. Sohel Mia", 1960);
const child2 = person("Nasima Akter", 1963);
const child3 = person("Md. Rafiqul Islam", 1966);
const grandchild = person("Mehedi Hasan", 1990);

const people = [
  grandfather,
  grandmother,
  father,
  mother,
  uncle,
  aunt,
  child1,
  child2,
  child3,
  grandchild,
];
const relationships = [
  rel(grandfather.id, father.id),
  rel(grandmother.id, father.id),
  rel(grandfather.id, uncle.id),
  rel(grandmother.id, uncle.id),
  rel(father.id, child1.id),
  rel(mother.id, child1.id),
  rel(father.id, child2.id),
  rel(mother.id, child2.id),
  rel(father.id, child3.id),
  rel(mother.id, child3.id),
  rel(child1.id, grandchild.id),
];
const marriages = [
  marriage(grandfather.id, grandmother.id),
  marriage(father.id, mother.id),
  marriage(uncle.id, aunt.id),
];

const result = computeLayout({
  mode: "topdown",
  people,
  relationships,
  marriages,
  width: 1400,
  height: 900,
});

const NODE_HEIGHT = 96;
const byId = new Map(result.nodes.map((n) => [n.id, n]));
const pad = 30;

let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="900" viewBox="0 0 1400 900" font-family="Segoe UI, sans-serif">`;
svg += `<rect width="1400" height="900" fill="#ffffff"/>`;

// Edges first so the cards sit on top of them.
for (const edge of result.edges) {
  const a = byId.get(edge.source)!;
  const b = byId.get(edge.target)!;
  const stroke = edge.kind === "marriage" ? "#b9bec7" : "#6fc3ac";

  if (edge.kind === "family" && edge.paths && edge.paths.length > 0) {
    // The same orthogonal bus the app draws, one stroke per part.
    for (const points of edge.paths) {
      if (points.length < 2) continue;
      const d = points
        .map((p, i) => (i === 0 ? `M ${p.x} ${p.y}` : `L ${p.x} ${p.y}`))
        .join(" ");
      svg += `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
  } else {
    const ax = a.x + a.width / 2;
    const ay = a.y + NODE_HEIGHT;
    const bx = b.x + b.width / 2;
    const by = b.y;
    const mid = (ay + by) / 2;
    svg += `<path d="M ${ax} ${ay} C ${ax} ${mid}, ${bx} ${mid}, ${bx} ${by}" fill="none" stroke="${stroke}" stroke-width="2"/>`;
  }
}

for (const node of result.nodes) {
  svg += `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${NODE_HEIGHT}" rx="10" fill="#ffffff" stroke="#e3e5e9" stroke-width="1.5"/>`;
  svg += `<circle cx="${node.x + 30}" cy="${node.y + 34}" r="18" fill="#e5f5ef"/>`;
  svg += `<text x="${node.x + 30}" y="${node.y + 39}" text-anchor="middle" font-size="13" font-weight="700" fill="#349783">${node.person.full_name.slice(0, 2).toUpperCase()}</text>`;
  // Show the full name; a card too narrow for it is the bug.
  svg += `<text x="${node.x + 56}" y="${node.y + 32}" font-size="13" font-weight="600" fill="#1f2937">${node.person.full_name}</text>`;
  svg += `<text x="${node.x + 56}" y="${node.y + 52}" font-size="12" fill="#6b7280">${node.person.birth_label}</text>`;
}
svg += `</svg>`;

const out = "scripts/_layout-preview.svg";
const fs = await import("node:fs");
fs.writeFileSync(out, svg);

// Also emit a PNG so the layout can be eyeballed without an SVG viewer.
try {
  const sharp = (await import("sharp")).default;
  await sharp(Buffer.from(svg)).png().toFile("scripts/_layout-preview.png");
} catch {
  // sharp is optional; the SVG above is the source of truth.
}

console.log("wrote", out);
console.log("node x positions:");
for (const node of result.nodes) {
  console.log(
    `  ${node.person.full_name.padEnd(28)} depth=${node.depth} x=${Math.round(node.x)} w=${Math.round(node.width)}`,
  );
}
console.log("natural width check:");
for (const node of result.nodes) {
  const natural = nodeWidthFor({ full_name: node.person.full_name });
  if (Math.abs(natural - node.width) > 0.5) {
    console.log(`  MISMATCH ${node.person.full_name}`);
  }
}
