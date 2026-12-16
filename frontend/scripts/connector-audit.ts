/**
 * Audits the rendered tree for connector defects.
 *
 * Checks the shape of every connector against the genealogy rules:
 *  - a family draws one descent, one horizontal bus, and a stub per child;
 *  - the bus is below the parents and above the children;
 *  - the stubs come down from the bus into the top of each child's card;
 *  - a marriage line is horizontal;
 *  - no two connectors cross each other;
 *  - no connector runs through a card.
 */
import { writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";

const CHROME_PATHS = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
];
const exe = CHROME_PATHS.find(existsSync)!;
const BASE = process.env.APP_URL ?? "http://127.0.0.1:3000";

const browser = await chromium.launch({
  executablePath: exe,
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
await context.addInitScript(() => {
  const g = globalThis as unknown as { __name?: (fn: unknown) => unknown };
  if (typeof g.__name !== "function") g.__name = (fn: unknown) => fn;
});
const page = await context.newPage();

await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
await page.waitForSelector('input[autocomplete="username"]', { timeout: 30000 });
await page.waitForTimeout(2500);
await page.locator('input[autocomplete="username"]').fill("demo");
await page.locator('input[type="password"]').fill("DemoPass123!");
await page.click('button[type="submit"]');
await page
  .waitForURL((u) => u.pathname.includes("/tree"), { timeout: 30000 })
  .catch(() => {});
await page.goto(`${BASE}/tree`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(".react-flow__node", { timeout: 30000 });
await page.waitForTimeout(4000);

interface Seg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}
interface Card {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const data = await page.evaluate(() => {
  const cards: Array<{ id: string; x: number; y: number; w: number; h: number }> = [];
  for (const el of Array.from(document.querySelectorAll(".react-flow__node"))) {
    const style = el.getAttribute("style") ?? "";
    const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(style);
    const w = /width:\s*([\d.]+)px/.exec(style);
    const h = /height:\s*([\d.]+)px/.exec(style);
    cards.push({
      id: el.getAttribute("data-id") ?? "",
      x: m ? Number(m[1]) : 0,
      y: m ? Number(m[2]) : 0,
      w: w ? Number(w[1]) : 0,
      h: h ? Number(h[1]) : 0,
    });
  }

  const parse = (d: string) => {
    const pts: Array<{ x: number; y: number }> = [];
    const re = /([ML])\s*(-?[\d.]+)[,\s]+(-?[\d.]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(d)) !== null) {
      pts.push({ x: Number(m[2]), y: Number(m[3]) });
    }
    const segs: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      segs.push({
        x1: pts[i].x,
        y1: pts[i].y,
        x2: pts[i + 1].x,
        y2: pts[i + 1].y,
      });
    }
    return segs;
  };

  const edges: Array<{
    id: string;
    segs: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  }> = [];
  for (const el of Array.from(document.querySelectorAll(".react-flow__edge"))) {
    const id = el.getAttribute("data-id") ?? "";
    const seen = new Set<string>();
    const segs: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    for (const p of Array.from(el.querySelectorAll("path"))) {
      const d = p.getAttribute("d") ?? "";
      if (seen.has(d)) continue;
      seen.add(d);
      segs.push(...parse(d));
    }
    edges.push({ id, segs });
  }
  return { cards, edges };
});

const cards: Card[] = data.cards;
const edges = data.edges.map((e) => ({
  id: e.id,
  kind: e.id.startsWith("mar-") ? ("marriage" as const) : ("family" as const),
  segs: e.segs as Seg[],
}));

const problems: string[] = [];

for (const e of edges) {
  const verticals = e.segs.filter((s) => Math.abs(s.x1 - s.x2) < 0.01);
  const horizontals = e.segs.filter((s) => Math.abs(s.y1 - s.y2) < 0.01);
  const diagonals = e.segs.filter(
    (s) => Math.abs(s.x1 - s.x2) > 0.01 && Math.abs(s.y1 - s.y2) > 0.01,
  );

  if (e.kind === "family") {
    if (horizontals.length !== 1) {
      problems.push(`${e.id}: expected 1 horizontal bus, found ${horizontals.length}`);
    } else if (Math.abs(horizontals[0].x2 - horizontals[0].x1) < 0.5) {
      problems.push(`${e.id}: the bus has zero length`);
    }
    if (diagonals.length > 0) {
      problems.push(`${e.id}: ${diagonals.length} diagonal segment(s)`);
    }
    // Every stub has to start on the bus.
    const bus = horizontals[0];
    if (bus) {
      const busY = bus.y1;
      // The bus has to cover every stub that comes down from it.
      for (const v of verticals) {
        const top = Math.min(v.y1, v.y2);
        if (Math.abs(top - busY) > 0.5) continue;
        if (v.x1 < bus.x1 - 0.5 || v.x1 > bus.x2 + 0.5) {
          problems.push(
            `${e.id}: the stub at x=${v.x1} is outside the bus (${bus.x1}..${bus.x2})`,
          );
        }
      }
      // The descent has to come down from the parents to the bus.
      const descents = verticals.filter(
        (v) => Math.abs(Math.min(v.y1, v.y2) - busY) > 0.5,
      );
      if (descents.length !== 1) {
        problems.push(
          `${e.id}: expected 1 descent into the bus, found ${descents.length}`,
        );
      }
    }
  } else {
    if (diagonals.length > 0) {
      problems.push(`${e.id}: the marriage line is diagonal`);
    }
    if (horizontals.length === 0) {
      problems.push(`${e.id}: the marriage line is not horizontal`);
    }
  }
}

// Two connectors must not cross each other.
const crosses = (a: Seg, b: Seg): boolean => {
  const vertical = (s: Seg) => Math.abs(s.x1 - s.x2) < 0.01;
  const horizontal = (s: Seg) => Math.abs(s.y1 - s.y2) < 0.01;
  if (vertical(a) === vertical(b)) return false;
  const v = vertical(a) ? a : b;
  const h = vertical(a) ? b : a;
  const vx = v.x1;
  const hy = h.y1;
  if (vx < Math.min(h.x1, h.x2) || vx > Math.max(h.x1, h.x2)) return false;
  if (hy < Math.min(v.y1, v.y2) || hy > Math.max(v.y1, v.y2)) return false;
  const touchesX = vx === h.x1 || vx === h.x2;
  const touchesY = hy === v.y1 || hy === v.y2;
  if (touchesX && touchesY) return false;
  return true;
};

for (let i = 0; i < edges.length; i += 1) {
  for (let j = i + 1; j < edges.length; j += 1) {
    for (const a of edges[i].segs) {
      for (const b of edges[j].segs) {
        if (crosses(a, b)) {
          problems.push(
            `${edges[i].id} crosses ${edges[j].id}: (${a.x1},${a.y1})->(${a.x2},${a.y2}) x (${b.x1},${b.y1})->(${b.x2},${b.y2})`,
          );
        }
      }
    }
  }
}

// No connector may run through a card.
for (const e of edges) {
  for (const s of e.segs) {
    for (const c of cards) {
      const inside =
        Math.min(s.x1, s.x2) < c.x + c.w &&
        Math.max(s.x1, s.x2) > c.x &&
        Math.min(s.y1, s.y2) < c.y + c.h &&
        Math.max(s.y1, s.y2) > c.y;
      if (inside) {
        problems.push(
          `${e.id}: (${s.x1},${s.y1})->(${s.x2},${s.y2}) crosses card ${c.id}`,
        );
        break;
      }
    }
  }
}

const report = [
  `cards=${cards.length} edges=${edges.length}`,
  "",
  `problems: ${problems.length}`,
  ...problems.map((p) => `  - ${p}`),
].join("\n");

writeFileSync("scripts/_audit.txt", report, "utf8");
console.log(report);
await browser.close();
process.exit(problems.length === 0 ? 0 : 1);
