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

const result = spawnSync(command, args, {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
  env: {
    // `NEXT_PUBLIC_UNIFIED_USER` (the dev-only auto sign-in flag) rides along
    // in `...process.env` untouched. It is deliberately NOT given an empty
    // default here: Next.js does not override a variable that is already
    // set, so an empty default would hide the value that
    // `frontend/.env.local` supplies. Leaving it unset lets the env file
    // decide, which keeps that file the single switch for the bypass.
    ...process.env,
    NEXT_PUBLIC_API_URL: apiUrl,
  },
});

if (result.error) {
  console.error(`\nFailed to run "${command}": ${result.error.message}\n`);
  process.exit(1);
}

process.exit(result.status ?? 0);
