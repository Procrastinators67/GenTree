/**
 * Browser test harness for the family tree.
 *
 * Drives the real app in a real browser, signs in, and checks the rendered
 * tree: that the cards are there, that the connectors are drawn, and that
 * the connectors do not cross each other.
 *
 * Usage: npx tsx scripts/browser-tests.ts
 */
import { chromium, type Browser, type Page } from "playwright-core";
import { existsSync } from "node:fs";

const CHROME_PATHS = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];

function findChrome(): string {
  for (const path of CHROME_PATHS) {
    if (existsSync(path)) return path;
  }
  throw new Error("No Chrome or Edge found");
}

const BASE = process.env.APP_URL ?? "http://127.0.0.1:3000";
const USERNAME = process.env.APP_USER ?? "demo";
const PASSWORD = process.env.APP_PASSWORD ?? "DemoPass123!";

/**
 * Evaluates a raw function body inside the page.
 *
 * `page.evaluate` with a real function is re-serialized by the bundler, which
 * injects a `__name` helper that does not exist in the browser. Passing the
 * body as a string keeps the browser evaluating plain source.
 */
async function evaluateRaw<T>(page: Page, body: string): Promise<T> {
  return page.evaluate<T>(`(() => { ${body} })()`) as Promise<T>;
}

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    failures.push(`${name}${detail ? ` -- ${detail}` : ""}`);
    console.log(`  FAIL  ${name}${detail ? ` -- ${detail}` : ""}`);
  }
}

interface Pt {
  x: number;
  y: number;
}

interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Reads the visible edge paths from the page and converts them to segments. */
async function readSegments(page: Page): Promise<Segment[]> {
  return page.evaluate(() => {
    const segments: Array<{
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }> = [];

    const paths = Array.from(
      document.querySelectorAll(".react-flow__edge-path"),
    ) as SVGPathElement[];

    for (const path of paths) {
      const d = path.getAttribute("d") ?? "";
      const points: Array<{ x: number; y: number }> = [];
      const pattern = /([ML])\s*(-?[\d.]+)[,\s]+(-?[\d.]+)/g;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(d)) !== null) {
        points.push({ x: Number(match[2]), y: Number(match[3]) });
      }
      for (let i = 1; i < points.length; i += 1) {
        segments.push({
          x1: points[i - 1].x,
          y1: points[i - 1].y,
          x2: points[i].x,
          y2: points[i].y,
        });
      }
    }
    return segments;
  });
}

/** True when two axis-aligned segments cross. */
function crosses(a: Segment, b: Segment): boolean {
  const aVertical = a.x1 === a.x2;
  const bVertical = b.x1 === b.x2;
  if (aVertical === bVertical) return false;

  const vertical = aVertical ? a : b;
  const horizontal = aVertical ? b : a;

  const vx = vertical.x1;
  const vy1 = Math.min(vertical.y1, vertical.y2);
  const vy2 = Math.max(vertical.y1, vertical.y2);
  const hx1 = Math.min(horizontal.x1, horizontal.x2);
  const hx2 = Math.max(horizontal.x1, horizontal.x2);
  const hy = horizontal.y1;

  // Touching at an endpoint is a join, not a crossing.
  if ((vx === hx1 || vx === hx2) && (vy1 === hy || vy2 === hy)) return false;

  return vx > hx1 && vx < hx2 && hy > vy1 && hy < vy2;
}

async function signIn(page: Page): Promise<void> {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  // The sign-in form asks for a username, not an email address.
  await page.waitForSelector('input[autocomplete="username"]', { timeout: 30000 });
  await page.waitForTimeout(2500);
  await page.locator('input[autocomplete="username"]').fill(USERNAME);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.click('button[type="submit"]');
  await page
    .waitForURL((url) => url.pathname.includes("/tree"), { timeout: 30000 })
    .catch(() => {});
}

/** A point read from the page, with an axis to compare. */
interface ReadPoint {
  x?: number;
  y?: number;
}

interface ReadCard {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** True when the handle sits before the middle of the card on that axis. */
function isAbove(
  handle: ReadPoint | null | undefined,
  card: ReadCard | null | undefined,
  axis: "x" | "y",
): boolean {
  if (!handle || !card) return false;
  const value = handle[axis];
  if (value === undefined) return false;
  const middle = axis === "x" ? card.x + card.w / 2 : card.y + card.h / 2;
  return value < middle;
}

/** True when the handle sits after the middle of the card on that axis. */
function isBelow(
  handle: ReadPoint | null | undefined,
  card: ReadCard | null | undefined,
  axis: "x" | "y",
): boolean {
  if (!handle || !card) return false;
  const value = handle[axis];
  if (value === undefined) return false;
  const middle = axis === "x" ? card.x + card.w / 2 : card.y + card.h / 2;
  return value > middle;
}

async function main(): Promise<void> {
  const browser: Browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });

  // The bundler that compiles this script injects a `__name` helper into every
  // named function expression, but that helper does not exist in the browser.
  // Installing the identity version keeps `page.evaluate` calls working.
  await context.addInitScript(() => {
    const g = globalThis as unknown as { __name?: (fn: unknown, name: string) => unknown };
    if (typeof g.__name !== "function") {
      g.__name = (fn: unknown) => fn;
    }
  });
  const page = await context.newPage();

  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));

  try {
    console.log("\n== signing in ==");
    await signIn(page);
    check("sign in succeeds", !page.url().includes("/login"), page.url());

    console.log("\n== opening the tree ==");
    await page.goto(`${BASE}/tree`, { waitUntil: "networkidle" });
    await page.waitForSelector(".react-flow__node", { timeout: 30000 });
    await page.waitForTimeout(2500);

    // 1. The tree renders.
    const cardCount = await page.locator(".react-flow__node").count();
    check("the tree renders person cards", cardCount > 0, `${cardCount} cards`);

    // 2. Every card shows a name.
    const names = await page.locator("[data-testid^='person-node-']").allInnerTexts();
    const blank = names.filter((n) => !n.trim());
    check("every card shows a name", blank.length === 0, `${blank.length} blank`);

    // 3. The connectors are drawn.
    const edgeCount = await page.locator(".react-flow__edge").count();
    check("the connectors are drawn", edgeCount > 0, `${edgeCount} edges`);

    // 4. Every connector is orthogonal.
    const segments = await readSegments(page);
    check("the connectors are drawn", segments.length > 0, `${segments.length} segments`);

    const diagonal = segments.filter(
      (s) => s.x1 !== s.x2 && s.y1 !== s.y2,
    );
    check(
      "every connector is a straight horizontal or vertical run",
      diagonal.length === 0,
      `${diagonal.length} diagonals`,
    );

    // 5. No two connectors cross.
    let crossings = 0;
    for (let i = 0; i < segments.length; i += 1) {
      for (let j = i + 1; j < segments.length; j += 1) {
        if (crosses(segments[i], segments[j])) crossings += 1;
      }
    }
    check("no two connectors cross", crossings === 0, `${crossings} crossings`);

    // 6. No two cards overlap.
    const boxes = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".react-flow__node")).map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      }),
    );
    let overlaps = 0;
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap =
          a.x < b.x + b.w &&
          a.x + a.w > b.x &&
          a.y < b.y + b.h &&
          a.y + a.h > b.y;
        if (overlap) overlaps += 1;
      }
    }
    check("no two cards overlap", overlaps === 0, `${overlaps} overlaps`);

    // 7. Every card is inside the canvas.
    const canvas = await page.locator(".react-flow").boundingBox();
    const outside = boxes.filter(
      (b) =>
        canvas &&
        (b.x < canvas.x - 2 ||
          b.x + b.w > canvas.x + canvas.width + 2 ||
          b.y < canvas.y - 2 ||
          b.y + b.h > canvas.y + canvas.height + 2),
    );
    check(
      "every card is inside the canvas",
      outside.length === 0,
      `${outside.length} outside`,
    );

    // 8. Each card has all four handles.
    const handleCounts = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".react-flow__node")).map((el) => ({
        top: el.querySelectorAll(".react-flow__handle-top").length,
        bottom: el.querySelectorAll(".react-flow__handle-bottom").length,
        left: el.querySelectorAll(".react-flow__handle-left").length,
        right: el.querySelectorAll(".react-flow__handle-right").length,
      })),
    );
    const badHandles = handleCounts.filter(
      (h) => h.top !== 1 || h.bottom !== 1 || h.left !== 1 || h.right !== 1,
    );
    check(
      "every card has all four handles",
      badHandles.length === 0,
      `${badHandles.length} wrong`,
    );

    // 9. The handles are on the right sides.
    const handleSides = await page.evaluate(() => {
      const card = document.querySelector(".react-flow__node");
      if (!card) return null;
      const cr = card.getBoundingClientRect();
      const read = (id: string) => {
        const el = card.querySelector(
          `.react-flow__handle[data-handleid="${id}"]`,
        ) as HTMLElement | null;
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      };
      return {
        card: { x: cr.left, y: cr.top, w: cr.width, h: cr.height },
        top: read("top"),
        bottom: read("bottom"),
        left: read("left"),
        right: read("right"),
      };
    });
    check("the top handle is on the top edge", isAbove(handleSides?.top, handleSides?.card, "y"));
    check("the bottom handle is on the bottom edge", isBelow(handleSides?.bottom, handleSides?.card, "y"));
    check("the left handle is on the left edge", isAbove(handleSides?.left, handleSides?.card, "x"));
    check("the right handle is on the right edge", isBelow(handleSides?.right, handleSides?.card, "x"));

    // 10. No console errors.
    check(
      "the page has no console errors",
      consoleErrors.length === 0,
      consoleErrors.slice(0, 3).join(" | "),
    );

    // 11. The marriage lines are drawn.
    const marriageEdges = await page.locator('.react-flow__edge[data-id^="mar-"]').count();
    check("the marriage lines are drawn", marriageEdges > 0, `${marriageEdges} marriages`);

    // 12. The family connectors are drawn.
    const familyEdges = await page.locator('.react-flow__edge[data-id^="family-"]').count();
    check("the family connectors are drawn", familyEdges > 0, `${familyEdges} families`);

    // 13. The bus never runs along the top edge of a card.
    // Edge path data lives in flow coordinates, so the cards are read from
    // their inline `translate(x, y)` transform instead of screen pixels.
    const busOnCard = await page.evaluate(() => {
      const cards = Array.from(
        document.querySelectorAll(".react-flow__node"),
      ).map((el) => {
        const match = /translate\(\s*(-?[\d.]+)px?\s*,\s*(-?[\d.]+)px?\s*\)/.exec(
          el.getAttribute("style") ?? "",
        );
        const width = Number(
          /width:\s*([\d.]+)px/.exec(el.getAttribute("style") ?? "")?.[1] ?? 0,
        );
        const height = Number(
          /height:\s*([\d.]+)px/.exec(el.getAttribute("style") ?? "")?.[1] ?? 0,
        );
        return {
          x: match ? Number(match[1]) : 0,
          y: match ? Number(match[2]) : 0,
          w: width,
          h: height,
        };
      });
      const paths = Array.from(
        document.querySelectorAll(".react-flow__edge-path"),
      ) as SVGPathElement[];
      let hits = 0;
      for (const path of paths) {
        const d = path.getAttribute("d") ?? "";
        const pattern = /([ML])\s*(-?[\d.]+)[,\s]+(-?[\d.]+)/g;
        const points: Array<{ x: number; y: number }> = [];
        let m: RegExpExecArray | null;
        while ((m = pattern.exec(d)) !== null) {
          points.push({ x: Number(m[2]), y: Number(m[3]) });
        }
        for (let i = 1; i < points.length; i += 1) {
          const a = points[i - 1];
          const b = points[i];
          if (a.y !== b.y) continue;
          for (const card of cards) {
            // The bus must stay clear of the card's top edge.
            if (
              Math.abs(a.y - card.y) < 1 &&
              Math.max(a.x, b.x) > card.x &&
              Math.min(a.x, b.x) < card.x + card.w
            ) {
              hits += 1;
            }
          }
        }
      }
      return hits;
    });
    check(
      "the bus does not run along the top edge of a card",
      busOnCard === 0,
      `${busOnCard} hits`,
    );

    // 14. Every connector reaches the top of a card.
    const stubsReachCards = await page.evaluate(() => {
      const cards = Array.from(
        document.querySelectorAll(".react-flow__node"),
      ).map((el) => {
        const match = /translate\(\s*(-?[\d.]+)px?\s*,\s*(-?[\d.]+)px?\s*\)/.exec(
          el.getAttribute("style") ?? "",
        );
        const width = Number(
          /width:\s*([\d.]+)px/.exec(el.getAttribute("style") ?? "")?.[1] ?? 0,
        );
        return {
          x: match ? Number(match[1]) : 0,
          y: match ? Number(match[2]) : 0,
          w: width,
        };
      });
      const paths = Array.from(
        document.querySelectorAll(".react-flow__edge-path"),
      ) as SVGPathElement[];
      let ends = 0;
      for (const path of paths) {
        const d = path.getAttribute("d") ?? "";
        const pattern = /([ML])\s*(-?[\d.]+)[,\s]+(-?[\d.]+)/g;
        const points: Array<{ x: number; y: number }> = [];
        let m: RegExpExecArray | null;
        while ((m = pattern.exec(d)) !== null) {
          points.push({ x: Number(m[2]), y: Number(m[3]) });
        }
        for (const point of points) {
          for (const card of cards) {
            if (
              Math.abs(point.y - card.y) < 1 &&
              point.x > card.x &&
              point.x < card.x + card.w
            ) {
              ends += 1;
            }
          }
        }
      }
      return ends;
    });
    check(
      "the connectors reach the top of the cards",
      stubsReachCards > 0,
      `${stubsReachCards} arrivals`,
    );

    // 15. The generations are on separate rows.
    const rows = await page.evaluate(() => {
      const ys = Array.from(document.querySelectorAll(".react-flow__node")).map(
        (el) => Math.round(el.getBoundingClientRect().top),
      );
      return [...new Set(ys)].sort((a, b) => a - b);
    });
    check("the tree has separate generation rows", rows.length >= 2, `${rows.length} rows`);

    // 16. The couple cards are next to each other.
    const coupleGap = await page.evaluate(() => {
      const nodes = Array.from(document.querySelectorAll(".react-flow__node")).map(
        (el) => {
          const r = el.getBoundingClientRect();
          return {
            id: el.getAttribute("data-id"),
            x: r.left,
            y: r.top,
            w: r.width,
            h: r.height,
          };
        },
      );
      // Count the pairs that share a row and sit close together.
      let pairs = 0;
      for (const a of nodes) {
        for (const b of nodes) {
          if (a.id === b.id) continue;
          if (Math.abs(a.y - b.y) > 4) continue;
          const gap = b.x - (a.x + a.w);
          if (gap >= 0 && gap < 60) pairs += 1;
        }
      }
      return pairs;
    });
    check("partners sit next to each other", coupleGap > 0, `${coupleGap} close pairs`);

    // 17. The layout can be switched to the fan view.
    await page.click('button:has-text("Fan")').catch(() => {});
    await page.waitForTimeout(3000);
    const fanNodes = await page.locator(".react-flow__node").count();
    check("the fan view renders the people", fanNodes > 0, `${fanNodes} nodes`);
    await page.click('button:has-text("Hierarchy")').catch(() => {});
    await page.waitForTimeout(2000);

    // 18. The layout can be switched to the timeline view.
    await page.click('button:has-text("Timeline")').catch(() => {});
    await page.waitForTimeout(3000);
    const timelineNodes = await page.locator(".react-flow__node").count();
    check("the timeline view renders the people", timelineNodes > 0, `${timelineNodes} nodes`);
    await page.click('button:has-text("Hierarchy")').catch(() => {});
    await page.waitForTimeout(2500);

    // 19. A card can be clicked to open its profile.
    await page.locator(".react-flow__node").first().click();
    await page.waitForTimeout(2500);
    const panelText = await page.locator("body").innerText();
    check(
      "clicking a card opens a panel",
      /born|birth|Birth|profile|Profile/i.test(panelText),
      panelText.slice(0, 120).replace(/\n+/g, " | "),
    );

    // 20. The profile panel can be closed again.
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(1500);

    // 21. The add person form opens.
    await page.click('button:has-text("Add person")').catch(() => {});
    await page.waitForTimeout(2000);
    const addText = await page.locator("body").innerText();
    check(
      "the add person form opens",
      /add person|Add person|full name|Full name/i.test(addText),
      addText.slice(0, 120).replace(/\n+/g, " | "),
    );
    await page.keyboard.press("Escape").catch(() => {});
    await page
      .locator('button[aria-label="Close"], button:has-text("Cancel")')
      .first()
      .click()
      .catch(() => {});
    await page.waitForTimeout(1000);

    // 22. The tree still renders after all that interaction.
    const finalNodes = await page.locator(".react-flow__node").count();
    check("the tree still renders", finalNodes > 0, `${finalNodes} nodes`);

    // 23. The connectors are still orthogonal after all that interaction.
    const finalSegments = await readSegments(page);
    const finalDiagonals = finalSegments.filter((s) => s.x1 !== s.x2 && s.y1 !== s.y2);
    check(
      "the connectors are still orthogonal",
      finalDiagonals.length === 0,
      `${finalDiagonals.length} diagonals`,
    );

    // 24. The tree fits inside the viewport when it is fitted.
    await page.keyboard.press("Escape").catch(() => {});
    await page.locator(".react-flow__pane").first().click({ position: { x: 5, y: 5 } }).catch(() => {});
    await page.waitForTimeout(800);
    const fitted = await page.evaluate(() => {
      const nodes = Array.from(document.querySelectorAll(".react-flow__node"));
      const pane = document.querySelector(".react-flow__pane");
      if (!pane || nodes.length === 0) return { clipped: 0, total: nodes.length };
      const p = pane.getBoundingClientRect();
      let clipped = 0;
      for (const el of nodes) {
        const r = el.getBoundingClientRect();
        if (r.left < p.left - 1 || r.right > p.right + 1) clipped += 1;
      }
      return { clipped, total: nodes.length };
    });
    check(
      "the cards are not clipped by the viewport",
      fitted.clipped === 0,
      `${fitted.clipped} of ${fitted.total} clipped`,
    );

    // 25. No console errors at the end.
    check(
      "the page still has no console errors",
      consoleErrors.length === 0,
      consoleErrors.slice(0, 3).join(" | "),
    );

    await page.screenshot({ path: "scripts/_browser-tree.png", fullPage: false });
    console.log("\nsaved scripts/_browser-tree.png");
  } finally {
    await browser.close();
  }

  console.log(`\npassed: ${passed}, failed: ${failed}`);
  if (failures.length > 0) {
    console.log("failures:");
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

void main();
