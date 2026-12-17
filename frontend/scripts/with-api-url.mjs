/**
 * Runs a command with NEXT_PUBLIC_API_URL guaranteed to be set.
 *
 * Next.js inlines `NEXT_PUBLIC_*` values into the client bundle at build
 * time. When the variable is absent the browser bundle throws
 * "NEXT_PUBLIC_API_URL was not set at build time", so every API call fails.
 *
 * This wrapper resolves the URL and exports it before the command starts:
 *
 *   1. `NEXT_PUBLIC_API_URL` from the environment (highest precedence).
 *   2. `NEXT_PUBLIC_API_URL` from `vars` in wrangler.jsonc (the deployed API).
 *   3. The local Django API, when `--local` is passed (the default for dev).
 *
 * Usage:
 *   node scripts/with-api-url.mjs [--local] <command> [args...]
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The Django API running locally via `python manage.py runserver 8000`. */
const LOCAL_API_URL = "http://127.0.0.1:8000";

function fromWrangler() {
  try {
    const raw = readFileSync(join(root, "wrangler.jsonc"), "utf8");
    // wrangler.jsonc allows comments, so strip them before parsing.
    const withoutComments = raw
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");
    const parsed = JSON.parse(withoutComments);
    return parsed?.vars?.NEXT_PUBLIC_API_URL;
  } catch {
    return undefined;
  }
}

/**
 * Read the testing-mode switches from `frontend/testing.flags.json`.
 *
 * The sign-in / sign-up forms are switched off while the app is being
 * tested. That switch used to live only in `frontend/.env.local`, which is
 * not committed, so a deployment built on another machine silently fell
 * back to the normal forms. The flags live in a committed file instead, so
 * the state of the app is visible in a diff and travels with the code.
 *
 * The file is JSON with a few "//" comment keys, so it is read as text and
 * the comment keys are stripped before parsing.
 */
function readTestingFlags() {
  try {
    const raw = readFileSync(join(root, "testing.flags.json"), "utf8");
    const withoutComments = raw.replace(/^\s*"\/\/.*$/gm, "");
    const parsed = JSON.parse(withoutComments);
    return typeof parsed?.unifiedUser === "boolean" ? parsed.unifiedUser : undefined;
  } catch {
    return undefined;
  }
}

const argv = process.argv.slice(2);
const useLocal = argv.includes("--local");
const rest = argv.filter((arg) => arg !== "--local");

// In local development the deployed URL would point at production, so the
// local API is used unless the environment says otherwise.
const apiUrl =
  process.env.NEXT_PUBLIC_API_URL?.trim() ||
  (useLocal ? LOCAL_API_URL : fromWrangler());

if (!apiUrl) {
  console.error(
    "\nNEXT_PUBLIC_API_URL is not set.\n\n" +
      "It must be present at build time so the API URL is inlined into the\n" +
      "client bundle. Set it in the environment, add it to `vars` in\n" +
      "frontend/wrangler.jsonc, or pass --local to use the local API.\n",
  );
  process.exit(1);
}

if (!/^https?:\/\//.test(apiUrl)) {
  console.error(
    `\nNEXT_PUBLIC_API_URL is not a valid URL: "${apiUrl}"\n` +
      "Expected an absolute http(s) URL.\n",
  );
  process.exit(1);
}

console.log(`Using API URL: ${apiUrl}`);

const [command, ...args] = rest;
if (!command) {
  console.error(
    "\nUsage: node scripts/with-api-url.mjs [--local] <command> [args...]\n",
  );
  process.exit(1);
}

// The testing-mode switch comes from the committed `testing.flags.json`, so
// it is the same on every machine and it travels with the code. An explicit
// environment value still wins, which is handy for a one-off build with the
// normal sign-in forms.
const unifiedUserFlag = readTestingFlags();
const unifiedUserFromEnv = process.env.NEXT_PUBLIC_UNIFIED_USER?.trim();
const unifiedUser =
  unifiedUserFromEnv !== undefined && unifiedUserFromEnv !== ""
    ? unifiedUserFromEnv === "1"
    : unifiedUserFlag;

const result = spawnSync(command, args, {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
  env: {
    ...process.env,
    NEXT_PUBLIC_API_URL: apiUrl,
    // The flag has to be present in the environment, because Next.js inlines
    // `NEXT_PUBLIC_*` values into the client bundle when it compiles. Without
    // it here the bundle would fall back to the value in `.env.local`.
    ...(unifiedUser === undefined
      ? {}
      : { NEXT_PUBLIC_UNIFIED_USER: unifiedUser ? "1" : "0" }),
  },
});

if (unifiedUser !== undefined) {
  console.log(
    `Using unified test user: ${unifiedUser ? "on" : "off"}` +
      (unifiedUserFromEnv
        ? " (from the environment)"
        : " (from testing.flags.json)"),
  );
}

if (result.error) {
  console.error(`\nFailed to run "${command}": ${result.error.message}\n`);
  process.exit(1);
}

process.exit(result.status ?? 0);
