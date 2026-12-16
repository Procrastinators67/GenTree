/**
 * ESM hooks that let Node import the tree page in a test.
 *
 * - CSS imports are redirected to an empty stub (Node cannot load `.css`).
 * - `next/navigation` is redirected to a stub, because the tree page calls
 *   `useRouter()`, which needs the Next.js app router context that a unit
 *   test does not provide.
 * - `next/image` is redirected to a stub, because the brand logo is a
 *   Next.js image component that needs the Next.js runtime.
 */
const CSS_STUB = new URL("./css-stub.mjs", import.meta.url).href;
const NAVIGATION_STUB = new URL("./navigation-stub.mjs", import.meta.url).href;
const IMAGE_STUB = new URL("./image-stub.mjs", import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith(".css")) {
    return { url: CSS_STUB, shortCircuit: true, format: "module" };
  }
  if (specifier === "next/navigation") {
    return { url: NAVIGATION_STUB, shortCircuit: true, format: "module" };
  }
  if (specifier === "next/image") {
    return { url: IMAGE_STUB, shortCircuit: true, format: "module" };
  }
  return nextResolve(specifier, context);
}
