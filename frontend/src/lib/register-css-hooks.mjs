/**
 * Node ESM hooks that let Node import the tree page in a test.
 *
 * - CSS imports are redirected to an empty stub (Node cannot load `.css`).
 * - `next/navigation` is redirected to a stub, because the tree page calls
 *   `useRouter()`, which needs the Next.js app router context that a unit
 *   test does not provide.
 */
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));

register(pathToFileURL(join(here, "css-hooks.mjs")));
