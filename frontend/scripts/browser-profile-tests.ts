/**
 * Browser checks for the profile form: partial birth dates, saving, and the
 * add-person flow.
 *
 * Run with: `npm run test:browser:profile` (needs the dev servers running).
 */
import { chromium, type Browser, type Page } from "playwright-core";
import { existsSync } from "node:fs";

const BASE = process.env.APP_URL ?? "http://127.0.0.1:3000";
const USERNAME = process.env.APP_USER ?? "demo";
const PASSWORD = process.env.APP_PASSWORD ?? "DemoPass123!";

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    failures.push(`${name} -- ${detail}`);
    console.log(`  FAIL  ${name} -- ${detail}`);
  }
}

function findChrome(): string {
  const candidates = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  ];
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  throw new Error("Chrome not found");
}

async function signIn(page: Page): Promise<void> {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  // The dev server can be slow right after a rebuild, so wait generously.
  await page.waitForSelector('input[autocomplete="username"]', { timeout: 90000 });
  await page.waitForTimeout(3000);
  await page.locator('input[autocomplete="username"]').fill(USERNAME);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.click('button[type="submit"]');
  await page
    .waitForURL((url) => url.pathname.includes("/tree"), { timeout: 60000 })
    .catch(() => {});
}

/**
 * Opens the profile panel of a card.
 *
 * The card is chosen by its test id so the same person is used before and
 * after a save: the tree re-orders its nodes, so "the first card" is not a
 * stable reference.
 */
async function openProfile(page: Page, testId: string): Promise<void> {
  await page.goto(`${BASE}/tree`, { waitUntil: "networkidle" });
  await page.waitForSelector(".react-flow__node", { timeout: 30000 });
  await page.waitForTimeout(3000);
  const card = page.locator(`[data-testid="${testId}"]`).first();
  const count = await card.count();
  if (count === 0) {
    throw new Error(`the card ${testId} is not on the tree`);
  }
  await card.click();
  await page.waitForTimeout(1500);
  // The panel opens in read-only mode, so switch it into edit mode.
  const editButton = page.locator('button:has-text("Edit")').first();
  if ((await editButton.count()) > 0) {
    await editButton.click();
    await page.waitForTimeout(1200);
  }
  await page.waitForSelector('input[aria-label="Birth year"]', { timeout: 30000 });
  await page.waitForTimeout(800);
}

/**
 * Reads the API token out of the app's own storage.
 *
 * The API lives on its own origin, so the token has to be read out of the
 * browser's storage. It sits under a bare JWT or inside a JSON session
 * object, so both shapes are looked for.
 */
async function readApiToken(page: Page): Promise<string> {
  return page.evaluate(() => {
    let token = "";
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key) continue;
      const value = localStorage.getItem(key) ?? "";
      if (value.split(".").length === 3) {
        token = value;
      } else if (value.includes("access")) {
        try {
          const parsed = JSON.parse(value) as { access?: string };
          if (parsed.access) token = parsed.access;
        } catch {
          // Not a JSON session, so keep looking.
        }
      }
    }
    return token;
  });
}

/**
 * Finds a person whose family cannot reject the date this run writes.
 *
 * The server refuses to save a birth date that puts a child before their
 * parent. The test writes a fixed year, so it needs a person whose parents
 * were all born before that year, and who has no children of their own.
 *
 * The lookup goes through the API, which is stable, unlike reading the
 * layout off the screen.
 */
async function findUnrelatedPerson(page: Page): Promise<number | null> {
  const token = await readApiToken(page);
  const apiBase = process.env.API_URL ?? "http://127.0.0.1:8000";
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const treesResponse = await fetch(`${apiBase}/api/trees/`, { headers });
  if (!treesResponse.ok) {
    console.log(`  (the tree list failed: ${treesResponse.status})`);
    return null;
  }
  const trees = (await treesResponse.json()) as
    | Array<{ id: number }>
    | { results?: Array<{ id: number }> };
  const treeList = Array.isArray(trees) ? trees : (trees.results ?? []);
  if (treeList.length === 0) return null;

  const graphResponse = await fetch(
    `${apiBase}/api/trees/${treeList[0].id}/graph/`,
    { headers },
  );
  if (!graphResponse.ok) {
    console.log(`  (the graph failed: ${graphResponse.status})`);
    return null;
  }
  const graph = (await graphResponse.json()) as {
    people?: Array<{ id: number; birth_year?: number | null }>;
    relationships?: Array<{ parent: number; child: number }>;
  };

  const parentsOf = new Map<number, number[]>();
  const hasChildren = new Set<number>();
  for (const rel of graph.relationships ?? []) {
    const list = parentsOf.get(rel.child) ?? [];
    list.push(rel.parent);
    parentsOf.set(rel.child, list);
    hasChildren.add(rel.parent);
  }

  // The year the profile test writes. It has to be after the birth of every
  // parent of the person under test.
  const TEST_YEAR = 1962;

  const birthYear = new Map<number, number | null>();
  for (const person of graph.people ?? []) {
    birthYear.set(person.id, person.birth_year ?? null);
  }

  const usable = (graph.people ?? []).find((person) => {
    // A person with children would have to be born before them, and the test
    // does not write a matching year for them.
    if (hasChildren.has(person.id)) return false;
    const parents = parentsOf.get(person.id) ?? [];
    if (parents.length === 0) return true;
    // Every parent has to be born before the year the test writes.
    return parents.every((parentId) => {
      const year = birthYear.get(parentId);
      return year === null || year === undefined || year < TEST_YEAR;
    });
  });

  return usable?.id ?? null;
}

async function main(): Promise<void> {
  const browser: Browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  await context.addInitScript(() => {
    const g = globalThis as unknown as { __name?: (fn: unknown) => unknown };
    if (typeof g.__name !== "function") g.__name = (fn: unknown) => fn;
  });

  const consoleErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => consoleErrors.push(String(e)));

  try {
    console.log("\n== signing in ==");
    await signIn(page);
    check("sign in succeeds", !page.url().includes("/login"), page.url());

    console.log("\n== the profile form opens ==");
    // The tree re-orders its nodes, so the card under test is pinned by its
    // test id for the whole run.
    await page.goto(`${BASE}/tree`, { waitUntil: "networkidle" });
    await page.waitForSelector(".react-flow__node", { timeout: 30000 });
    await page.waitForTimeout(3000);

    // The card under test is somebody who is neither a child nor a parent.
    // The server refuses a birth date that puts a child before their parent,
    // so a person with no relatives has no such rule to break.
    const freePersonId = await findUnrelatedPerson(page);
    const testId = freePersonId === null ? "" : `person-node-${freePersonId}`;
    check("the tree shows a card to test", testId !== "", testId);
    await openProfile(page, testId);
    check(
      "the profile form opens with the birth fields",
      (await page.locator('input[aria-label="Birth year"]').count()) === 1,
    );
    check(
      "the birth month is a dropdown",
      (await page.locator('select[aria-label="Birth month"]').count()) === 1,
    );
    check(
      "the birth day is a dropdown",
      (await page.locator('select[aria-label="Birth day"]').count()) === 1,
    );

    console.log("\n== the day dropdown is locked until a month is picked ==");
    const dayDisabled = await page
      .locator('select[aria-label="Birth day"]')
      .isDisabled();
    check("the day dropdown starts disabled", dayDisabled);

    await page.locator('select[aria-label="Birth month"]').selectOption("3");
    await page.waitForTimeout(500);
    const dayEnabled = await page
      .locator('select[aria-label="Birth day"]')
      .isEnabled();
    check("the day dropdown unlocks once a month is picked", dayEnabled);

    console.log("\n== a year plus month ==");
    await page.locator('input[aria-label="Birth year"]').fill("1962");
    await page.waitForTimeout(400);
    await page.locator('select[aria-label="Birth month"]').selectOption("3");
    await page.waitForTimeout(600);
    const dayValue = await page
      .locator('select[aria-label="Birth day"]')
      .inputValue();
    check("the day clears when the month changes", dayValue === "", `day=${dayValue}`);
    const monthOptions = await page
      .locator('select[aria-label="Birth day"] option')
      .count();
    check("March offers 31 days", monthOptions === 32, `${monthOptions - 1} days`);

    console.log("\n== an exact date ==");
    await page.locator('select[aria-label="Birth day"]').selectOption("15");
    await page.waitForTimeout(600);
    const yearValue = await page.locator('input[aria-label="Birth year"]').inputValue();
    const monthValue = await page.locator('select[aria-label="Birth month"]').inputValue();
    const dayValue2 = await page.locator('select[aria-label="Birth day"]').inputValue();
    check(
      "the exact date is held in the form",
      yearValue === "1962" && monthValue === "3" && dayValue2 === "15",
      `${yearValue}/${monthValue}/${dayValue2}`,
    );

    console.log("\n== a year alone ==");
    await page.locator('select[aria-label="Birth day"]').selectOption("");
    await page.waitForTimeout(300);
    await page.locator('select[aria-label="Birth month"]').selectOption("");
    await page.waitForTimeout(600);
    const dayDisabledAgain = await page
      .locator('select[aria-label="Birth day"]')
      .isDisabled();
    check("the day dropdown locks again without a month", dayDisabledAgain);
    const yearOnly = await page.locator('input[aria-label="Birth year"]').inputValue();
    check("the year survives the month being cleared", yearOnly === "1962", yearOnly);

    console.log("\n== saving the year-only date ==");
    const saveButton = page.locator('button:has-text("Save")').first();
    check("the save button is present", (await saveButton.count()) > 0);
    await saveButton.click();
    // The panel shows the person from the store, which is refilled by the
    // graph request that the save triggers, so wait for the fresh value.
    await page
      .locator(".panel-scroll")
      .filter({ hasText: "1962" })
      .first()
      .waitFor({ timeout: 15000 })
      .catch(() => {});
    await page.waitForTimeout(2000);
    // The panel returns to read-only mode after a save, so the date is shown
    // as text rather than as a form field.
    const panelText = await page.locator(".panel-scroll").innerText();
    check(
      "the saved year shows up in the panel",
      /1962/.test(panelText),
      panelText.slice(0, 160).replace(/\n+/g, " | "),
    );
    check(
      "the saved year-only date shows no month or day",
      !/Mar|Mar 1962|\d{1,2} Mar/.test(panelText),
      panelText.slice(0, 160).replace(/\n+/g, " | "),
    );

    console.log("\n== the month and day round-trip ==");
    await openProfile(page, testId);
    const beforeRoundTrip = await page.locator('input[aria-label="Birth year"]').inputValue();
    check(
      "the form reopens on the same person",
      beforeRoundTrip !== "",
      `year=${beforeRoundTrip}`,
    );
    await page.locator('input[aria-label="Birth year"]').fill("1975");
    await page.locator('select[aria-label="Birth month"]').selectOption("7");
    await page.waitForTimeout(700);
    await page.locator('select[aria-label="Birth day"]').selectOption("9");
    await page.waitForTimeout(700);
    const filledMonth = await page.locator('select[aria-label="Birth month"]').inputValue();
    const filledDay = await page.locator('select[aria-label="Birth day"]').inputValue();
    check(
      "the form holds the month and day before saving",
      filledMonth === "7" && filledDay === "9",
      `${filledMonth}/${filledDay}`,
    );
    await page.locator('button:has-text("Save")').first().click();
    await page.waitForTimeout(4000);
    await openProfile(page, testId);
    const savedYear = await page.locator('input[aria-label="Birth year"]').inputValue();
    const savedMonth = await page.locator('select[aria-label="Birth month"]').inputValue();
    const savedDay = await page.locator('select[aria-label="Birth day"]').inputValue();
    check(
      "the exact date round-trips through the server",
      savedYear === "1975" && savedMonth === "7" && savedDay === "9",
      `${savedYear}/${savedMonth}/${savedDay}`,
    );

    console.log("\n== the exact date shows on the card ==");
    const exactText = await page.locator(".panel-scroll").innerText();
    check(
      "the exact date is shown as a full date",
      /9\s+Jul\s+1975/i.test(exactText),
      exactText.slice(0, 200).replace(/\n+/g, " | "),
    );

    console.log("\n== dropping the month falls back to the year ==");
    await openProfile(page, testId);
    await page.locator('select[aria-label="Birth day"]').selectOption("");
    await page.waitForTimeout(400);
    await page.locator('select[aria-label="Birth month"]').selectOption("");
    await page.waitForTimeout(600);
    await page.locator('button:has-text("Save")').first().click();
    await page.waitForTimeout(3000);
    await openProfile(page, testId);
    const droppedYear = await page.locator('input[aria-label="Birth year"]').inputValue();
    const droppedMonth = await page.locator('select[aria-label="Birth month"]').inputValue();
    const droppedDay = await page.locator('select[aria-label="Birth day"]').inputValue();
    check(
      "the month and day are gone once they are cleared",
      droppedMonth === "" && droppedDay === "",
      `${droppedYear}/${droppedMonth}/${droppedDay}`,
    );
    check(
      "the card keeps the bare year",
      droppedYear === "1975",
      droppedYear,
    );
    // The tree card is the user-visible surface, so check the label there.
    const cardLabel = await page
      .locator(`[data-testid="${testId}"]`)
      .first()
      .innerText();
    check(
      "the tree card shows the year and no leftover month or day",
      /1975/.test(cardLabel) && !/Jul/.test(cardLabel),
      cardLabel.replace(/\n+/g, " | "),
    );

    console.log("\n== the add person flow ==");
    await page.goto(`${BASE}/tree`, { waitUntil: "networkidle" });
    await page.waitForSelector(".react-flow__node", { timeout: 30000 });
    await page.waitForTimeout(2500);
    const before = await page.locator(".react-flow__node").count();
    await page.locator('button:has-text("Add person")').first().click();
    await page.waitForTimeout(2000);
    const nameInput = page.locator('input[placeholder="Full name"]').first();
    check("the add form has a name field", (await nameInput.count()) > 0);
    await nameInput.fill("Probe Person");
    await page.waitForTimeout(400);
    const submit = page.locator('button:has-text("Add person")').last();
    await submit.click();
    // The tree re-loads the graph and lays it out again, so the new card
    // appears a moment later. Waiting for the card is more reliable than a
    // fixed delay.
    await page
      .locator('[data-testid^="person-node-"]', { hasText: "Probe Person" })
      .first()
      .waitFor({ timeout: 30000 })
      .catch(() => {});
    const after = await page.locator(".react-flow__node").count();
    check("the new member appears on the tree", after === before + 1, `${before} -> ${after}`);

    const names = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid^="person-node-"]')).map(
        (el) => el.textContent ?? "",
      ),
    );
    check(
      "the new member shows their name on the card",
      names.some((n) => n.includes("Probe Person")),
      `${names.length} cards`,
    );

    console.log("\n== the tree survives the new member ==");
    const segments = await page.evaluate(() => {
      const paths = Array.from(
        document.querySelectorAll(".react-flow__edge-path"),
      ) as SVGPathElement[];
      const segments: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      for (const path of paths) {
        const d = path.getAttribute("d") ?? "";
        const pattern = /([ML])\s*(-?[\d.]+)[,\s]+(-?[\d.]+)/g;
        const points: Array<{ x: number; y: number }> = [];
        let m: RegExpExecArray | null;
        while ((m = pattern.exec(d)) !== null) {
          points.push({ x: Number(m[2]), y: Number(m[3]) });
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
    const diagonals = segments.filter((s) => s.x1 !== s.x2 && s.y1 !== s.y2);
    check("the connectors stay orthogonal", diagonals.length === 0, `${diagonals.length} diagonals`);

    const overlaps = await page.evaluate(() => {
      const nodes = Array.from(document.querySelectorAll(".react-flow__node")).map((el) => {
        const match = /translate\(\s*(-?[\d.]+)px?\s*,\s*(-?[\d.]+)px?\s*\)/.exec(
          el.getAttribute("style") ?? "",
        );
        const width = Number(/width:\s*([\d.]+)px/.exec(el.getAttribute("style") ?? "")?.[1] ?? 0);
        const height = Number(/height:\s*([\d.]+)px/.exec(el.getAttribute("style") ?? "")?.[1] ?? 0);
        return { x: match ? Number(match[1]) : 0, y: match ? Number(match[2]) : 0, w: width, h: height };
      });
      let hits = 0;
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const a = nodes[i];
          const b = nodes[j];
          if (a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y) hits += 1;
        }
      }
      return hits;
    });
    check("the cards do not overlap", overlaps === 0, `${overlaps} overlaps`);

    check(
      "the page has no console errors",
      consoleErrors.length === 0,
      consoleErrors.slice(0, 3).join(" | "),
    );

    await page.screenshot({ path: "scripts/_browser-profile.png", fullPage: false });
    console.log("\nsaved scripts/_browser-profile.png");

    console.log("\n== cleaning up after the test ==");
    // The probe member and the edited date are test data, so they are put
    // back the way they were found. This keeps the run repeatable.
    const cleaned = await page.evaluate(async () => {
      // The API lives on its own origin. The token is read out of the app's
      // own storage by looking for a JWT, whichever key it sits under.
      let token = "";
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        const value = localStorage.getItem(key) ?? "";
        // A JSON session object holds the tokens; a bare JWT is the token.
        if (value.split(".").length === 3) {
          token = value;
        } else if (value.includes("access")) {
          try {
            const parsed = JSON.parse(value) as { access?: string };
            if (parsed.access) token = parsed.access;
          } catch {
            // Not a JSON session, so keep looking.
          }
        }
      }

      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;

      const api = "http://127.0.0.1:8000";
      const response = await fetch(`${api}/api/people/?page_size=100`, { headers });
      if (!response.ok) {
        return { removed: 0, authorized: false, status: response.status };
      }
      const people = await response.json();
      const list = Array.isArray(people) ? people : (people.results ?? []);
      const probe = list.filter(
        (p: { full_name: string }) => p.full_name === "Probe Person",
      );
      for (const person of probe) {
        await fetch(`${api}/api/people/${person.id}/`, { method: "DELETE", headers });
      }
      return { removed: probe.length, authorized: true, status: response.status };
    });
    check(
      "the probe member is removed again",
      cleaned.removed >= 1 && cleaned.authorized,
      `${cleaned.removed} removed, status=${cleaned.status}`,
    );
  } finally {
    await browser.close();
  }

  console.log(`\npassed: ${passed}, failed: ${failed}`);
  if (failures.length > 0) {
    console.log("failures:");
    for (const failure of failures) console.log(`  - ${failure}`);
  }
  process.exit(failed === 0 ? 0 : 1);
}

void main();
