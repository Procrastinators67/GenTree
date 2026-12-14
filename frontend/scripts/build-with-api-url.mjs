/**
 * Runs the OpenNext build with NEXT_PUBLIC_API_URL guaranteed to be set.
 *
 * Next.js inlines `NEXT_PUBLIC_*` values into the client bundle at build time.
 * When the variable is absent the browser silently falls back to
 * http://127.0.0.1:8000 and every API call fails with an opaque network error
 * that looks like a server outage. This wrapper resolves the URL (from the
 * environment, or from `vars` in wrangler.jsonc) and exports it before the
 * build starts, so the correct value is always inlined.
 *
 * Usage: node scripts/build-with-api-url.mjs <command> [args...]
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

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

const apiUrl = process.env.NEXT_PUBLIC_API_URL?.trim() || fromWrangler();

if (!apiUrl) {
  console.error(
    "\nNEXT_PUBLIC_API_URL is not set.\n\n" +
      "It must be present at build time so the API URL is inlined into the\n" +
      "client bundle. Set it in the environment, or add it to `vars` in\n" +
      "frontend/wrangler.jsonc.\n",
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

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error("\nUsage: node scripts/build-with-api-url.mjs <command> [args...]\n");
  process.exit(1);
}

const result = spawnSync(command, args, {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, NEXT_PUBLIC_API_URL: apiUrl },
});

if (result.error) {
  console.error(`\nFailed to run "${command}": ${result.error.message}\n`);
  process.exit(1);
}

process.exit(result.status ?? 0);
