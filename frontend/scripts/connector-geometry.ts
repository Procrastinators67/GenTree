/**
 * Checks the connector geometry of the seeded tree in flow coordinates.
 *
 * The browser test covers the general rules; this one reports the exact
 * geometry so a suspect bus can be traced back to the family that owns it.
 */
import { chromium, type Browser, type Page } from "playwright-core";
import { existsSync } from "node:fs";

const BASE = "http://127.0.0.1:3000";

function findChrome(): string {
  const candidates = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  ];
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  throw new Error("Chrome not found");
}

async function main(): Promise<void> {
  const browser: Browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page: Page = await context.newPage();
  await context.addInitScript(() => {
    const g = globalThis as unknown as { __name?: (fn: unknown) => unknown };
    if (typeof g.__name !== "function") g.__name = (fn: unknown) => fn;
  });

  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('input[autocomplete="username"]', { timeout: 60000 });
  await page.waitForTimeout(2000);
  await page.locator('input[autocomplete="username"]').fill("demo");
  await page.locator('input[type="password"]').fill("DemoPass123!");
  await page.click('button[type="submit"]');
  await page.waitForTimeout(6000);
  await page.goto(`${BASE}/tree`, { waitUntil: "networkidle" });
  await page.waitForSelector(".react-flow__node", { timeout: 60000 });
  await page.waitForTimeout(4000);

  const report = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll(".react-flow__node")).map((el) => {
      const style = el.getAttribute("style") ?? "";
      const match = /translate\(\s*(-?[\d.]+)px?\s*,\s*(-?[\d.]+)px?\s*\)/.exec(style);
      const width = Number(/width:\s*([\d.]+)px/.exec(style)?.[1] ?? 0);
      const height = Number(/height:\s*([\d.]+)px/.exec(style)?.[1] ?? 0);
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      return {
        id: el.getAttribute("data-id"),
        x: match ? Number(match[1]) : 0,
        y: match ? Number(match[2]) : 0,
        w: width,
        h: height,
        text,
      };
    });

    const edges = Array.from(document.querySelectorAll(".react-flow__edge")).map((el) => {
      const id = el.getAttribute("data-id") ?? "";
      const paths = Array.from(el.querySelectorAll(".react-flow__edge-path")).map((p) => {
        const d = p.getAttribute("d") ?? "";
        const points: Array<{ x: number; y: number }> = [];
        const pattern = /([ML])\s*(-?[\d.]+)[,\s]+(-?[\d.]+)/g;
        let m: RegExpExecArray | null;
        while ((m = pattern.exec(d)) !== null) {
          points.push({ x: Number(m[2]), y: Number(m[3]) });
        }
        return points;
      });
      return { id, paths };
    });

    // A bus that sits on the top edge of a card is the defect to find.
    const problems: string[] = [];
    for (const edge of edges) {
      for (const points of edge.paths) {
        for (let i = 1; i < points.length; i += 1) {
          const a = points[i - 1];
          const b = points[i];
          if (a.y !== b.y) continue;
          for (const card of cards) {
            if (
              Math.abs(a.y - card.y) < 1 &&
              Math.max(a.x, b.x) > card.x + 1 &&
              Math.min(a.x, b.x) < card.x + card.w - 1
            ) {
              problems.push(
                `${edge.id}: horizontal run y=${a.y} from x=${a.x} to x=${b.x} runs along the top of card ${card.id} (${card.text.slice(0, 28)})`,
              );
            }
          }
        }
      }
    }

    // A vertical stub that stops inside a card rather than on its edge.
    const stubs: string[] = [];
    for (const edge of edges) {
      for (const points of edge.paths) {
        for (const point of points) {
          for (const card of cards) {
            const insideX = point.x > card.x && point.x < card.x + card.w;
            const insideY = point.y > card.y && point.y < card.y + card.h;
            if (insideX && insideY) {
              stubs.push(
                `${edge.id}: point (${point.x}, ${point.y}) is inside card ${card.id} (${card.text.slice(0, 28)})`,
              );
            }
          }
        }
      }
    }

    return { cards, edges, problems, stubs };
  });

  console.log("=== cards ===");
  for (const card of report.cards) {
    console.log(
      `  ${String(card.id).padEnd(4)} x=${String(Math.round(card.x)).padEnd(5)} y=${String(Math.round(card.y)).padEnd(5)} w=${String(Math.round(card.w)).padEnd(4)} h=${String(Math.round(card.h)).padEnd(4)} ${card.text.slice(0, 30)}`,
    );
  }

  console.log("\n=== edges ===");
  for (const edge of report.edges) {
    const strokes = edge.paths.map((p) =>
      p.map((pt) => `(${pt.x},${pt.y})`).join("->"),
    );
    console.log(`  ${edge.id.padEnd(12)} ${strokes.join("  |  ")}`);
  }

  console.log("\n=== buses running along a card's top edge ===");
  if (report.problems.length === 0) console.log("  none");
  for (const problem of report.problems) console.log(`  ${problem}`);

  console.log("\n=== connector points inside a card ===");
  if (report.stubs.length === 0) console.log("  none");
  for (const stub of report.stubs) console.log(`  ${stub}`);

  await browser.close();
}

void main();
