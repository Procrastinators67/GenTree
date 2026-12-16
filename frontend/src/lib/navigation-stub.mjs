/**
 * Stub for `next/navigation` used during Node tests.
 *
 * The tree page calls `useRouter()`; without the Next.js app router context
 * that call throws, so the page cannot be mounted in a unit test.
 */
const router = {
  push: () => {},
  replace: () => {},
  refresh: () => {},
  back: () => {},
  forward: () => {},
  prefetch: () => {},
};

export function useRouter() {
  return router;
}

export function usePathname() {
  return "/tree";
}

export function useSearchParams() {
  return new URLSearchParams();
}

export function useParams() {
  return {};
}

export function redirect() {}
export function permanentRedirect() {}
export function notFound() {}
