/**
 * Thin API client for the GenTree Django backend.
 * Tokens are kept in localStorage and refreshed transparently on 401.
 */
import { useAppStore } from "@/store/useAppStore";

import type {
  AuthUser,
  Digest,
  DuplicateFlag,
  Invite,
  KinshipResult,
  LifeEvent,
  MapPoint,
  Member,
  Person,
  TimelineEntry,
  Tree,
  TreeGraph,
} from "./types";

/**
 * Base URL of the Django API.
 *
 * `NEXT_PUBLIC_*` values are inlined into the client bundle at build time, so
 * this must be set while building. If it is missing the browser would fall back
 * to localhost and every request would fail with an opaque network error, so
 * we throw a message that says what actually went wrong.
 */
const API_BASE = (() => {
  const configured = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
  if (configured) return configured;
  // Server side (tests, tooling) there is no bundle to inline into, so the
  // local API is a safe default.
  if (typeof window === "undefined") return "http://127.0.0.1:8000";
  // In the browser the value should have been inlined at build time. Do not
  // throw here: this module is imported while the bundle is still evaluating,
  // so throwing here replaces the whole page with a runtime error instead of
  // letting the app render and explain the problem.
  return "";
})();

/** True when the API URL was inlined into the bundle. */
export function isApiUrlConfigured(): boolean {
  return API_BASE !== "";
}

/** The message shown when the API URL is missing from the bundle. */
export function getApiBaseErrorMessage(): string {
  return (
    "NEXT_PUBLIC_API_URL was not set at build time. " +
    "Set it before building so the API URL is inlined into the client bundle."
  );
}

/**
 * The API base URL to call.
 *
 * Throws when the URL was not inlined at build time, so the caller can show
 * an actionable message instead of failing with an opaque network error.
 */
export function getApiBase(): string {
  if (!API_BASE) {
    throw new Error(getApiBaseErrorMessage());
  }
  return API_BASE;
}

const ACCESS_KEY = "gentree.access";
const REFRESH_KEY = "gentree.refresh";

export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(ACCESS_KEY);
}

export function getRefreshToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(REFRESH_KEY);
}

export function setTokens(access: string, refresh?: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(ACCESS_KEY, access);
  if (refresh) window.localStorage.setItem(REFRESH_KEY, refresh);
}

export function clearTokens(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(ACCESS_KEY);
  window.localStorage.removeItem(REFRESH_KEY);
}

export class ApiError extends Error {
  status: number;
  payload: unknown;

  constructor(status: number, message: string, payload?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

/**
 * A request that never reached the server.
 *
 * `status` is 0, because no status code ever arrived: the browser could not
 * open the connection, so the server was down, the address was wrong, or the
 * request was blocked.
 */
export class NetworkError extends ApiError {
  constructor(message: string, payload?: unknown) {
    super(0, message, payload);
    this.name = "NetworkError";
  }
}

/** The message shown when the server could not be reached at all. */
export const NETWORK_ERROR_MESSAGE =
  "We could not reach the server. Check that it is running, then try again.";

/**
 * The message shown when a session has run out and cannot be renewed.
 */
export const SESSION_EXPIRED_MESSAGE =
  "Your session has expired. Please sign in again.";

/**
 * Why a token refresh did not work.
 *
 * The two cases need different messages: a missing refresh token means the
 * session was never stored, while a rejected one means the stored session has
 * expired and must be replaced.
 */
export type RefreshFailure = "no-token" | "rejected" | "network";

/**
 * Try to renew the access token.
 *
 * Reports whether the token was renewed, and when it was not, why. The
 * reason matters: a missing refresh token means the session was never
 * stored, while a rejected one means the stored session has expired.
 */
export async function refreshAccessToken(): Promise<
  { ok: true } | { ok: false; reason: RefreshFailure }
> {
  const refresh = getRefreshToken();
  if (!refresh) return { ok: false, reason: "no-token" };
  try {
    const response = await fetch(`${getApiBase()}/api/auth/token/refresh/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh }),
    });
    if (!response.ok) {
      // The stored refresh token is no longer accepted, so the session is
      // over and the user has to sign in again.
      console.error(
        `Token refresh rejected with status ${response.status}.`,
      );
      return { ok: false, reason: "rejected" };
    }
    const data = (await response.json()) as { access?: string };
    if (!data.access) {
      console.error("Token refresh answered without an access token.");
      return { ok: false, reason: "rejected" };
    }
    setTokens(data.access);
    return { ok: true };
  } catch (err) {
    console.error("Token refresh could not reach the server.", err);
    return { ok: false, reason: "network" };
  }
}

interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  auth?: boolean;
  /** Internal flag preventing infinite refresh loops. */
  _retry?: boolean;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const { body, auth = true, _retry, headers, ...rest } = options;

  const finalHeaders = new Headers(headers);
  let payload: BodyInit | undefined;

  if (body !== undefined) {
    finalHeaders.set("Content-Type", "application/json");
    payload = JSON.stringify(body);
  }

  if (auth) {
    const token = getAccessToken();
    if (token) finalHeaders.set("Authorization", `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(`${getApiBase()}${path}`, {
      ...rest,
      headers: finalHeaders,
      body: payload,
    });
  } catch (err) {
    // A missing build-time API URL is a configuration problem, not a server
    // problem. Report it as such so the UI can show the real cause.
    if (!isApiUrlConfigured()) {
      throw new ApiError(0, getApiBaseErrorMessage(), null);
    }
    // The request never reached the server, so there is no status code to
    // report. Say so plainly instead of letting "Failed to fetch" reach the
    // person, and keep the original error for the console.
    console.error(`Request to ${path} could not reach the server.`, err);
    throw new NetworkError(NETWORK_ERROR_MESSAGE, err);
  }

  if (response.status === 401 && auth && !_retry) {
    const refreshed = await refreshAccessToken();
    if (refreshed.ok) {
      return apiRequest<T>(path, { ...options, _retry: true });
    }
    // The session could not be renewed. The 401 that came back was not a
    // permission problem but an expired session, so say that instead.
    console.error(
      `Session could not be renewed for ${path}: ${refreshed.reason}.`,
    );
    if (refreshed.reason === "network") {
      throw new NetworkError(NETWORK_ERROR_MESSAGE, null);
    }
    throw new ApiError(401, SESSION_EXPIRED_MESSAGE, null);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      // The body is not JSON. Django's own error page is HTML, and it must
      // never be shown to the person, so it is kept only for the console.
      console.error(
        `Request to ${path} answered with a non-JSON body (status ${response.status}).`,
        text.slice(0, 500),
      );
      data = null;
    }
  }

  if (!response.ok) {
    const message = extractErrorMessage(data, response.status);
    throw new ApiError(response.status, message, data);
  }

  // A successful response with a body that was not JSON is not usable data.
  if (data === null && text) {
    console.error(
      `Request to ${path} answered with an unreadable body (status ${response.status}).`,
    );
  }

  return data as T;
}

/**
 * Turn an API error payload into a message a person can act on.
 *
 * Django REST Framework reports errors in several shapes:
 *   - `{"detail": "..."}` for general failures,
 *   - `{"username": ["This username is taken."]}` for field validation,
 *   - `["...errors..."]` for a bare list.
 * All of them are flattened to a single readable line.
 *
 * When the body carries nothing a person can act on, the status code
 * decides the message, so a bare "something went wrong" is never shown.
 */
export function extractErrorMessage(data: unknown, status: number): string {
  // A string body is either plain text or an HTML error page. An HTML page
  // is never shown, because it is a wall of markup the person cannot use.
  if (typeof data === "string") {
    const text = data.trim();
    if (!text.startsWith("<")) return text;
    console.error(
      `The server answered with an HTML error page (status ${status}).`,
    );
    return statusFallbackMessage(status);
  }

  if (!data || typeof data !== "object") {
    return statusFallbackMessage(status);
  }

  // `{"detail": "..."}` - the general form.
  if ("detail" in data) {
    const detail = (data as { detail: unknown }).detail;
    if (typeof detail === "string" && detail.trim()) return detail.trim();
    // `{"detail": ["..."]}` - the general form with several lines.
    if (Array.isArray(detail)) {
      const joined = detail
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .join(" ");
      if (joined) return joined;
    }
  }

  // `{"field": ["message", ...]}` - field level validation errors.
  //
  // A bare list of messages is handled here too: its entries are read with
  // their index as the key, and the messages are joined the same way.
  const parts: string[] = [];
  for (const [field, value] of Object.entries(data as Record<string, unknown>)) {
    if (field === "detail") continue;
    const messages = Array.isArray(value) ? value : [value];
    for (const message of messages) {
      if (typeof message === "string" && message.trim()) {
        parts.push(message.trim());
      }
    }
  }
  if (parts.length > 0) return parts.join(" ");

  return statusFallbackMessage(status);
}

/**
 * The message to show when the server did not send anything a person can
 * act on.
 *
 * The status code is the only signal left, so it decides the wording. Each
 * message says what happened and what to do next.
 */
export function statusFallbackMessage(status: number): string {
  if (status === 400) {
    return "Those details do not look right. Please check them and try again.";
  }
  if (status === 401) return SESSION_EXPIRED_MESSAGE;
  if (status === 403) return "You do not have permission to do that.";
  if (status === 404) return "We could not find what you were looking for.";
  if (status === 409) {
    return "That conflicts with something that already exists.";
  }
  if (status === 413) return "That file is too large.";
  if (status === 429) {
    return "Too many attempts. Please wait a moment and try again.";
  }
  if (status >= 500) {
    return "Something went wrong on our end. Your work was not saved. Please try again.";
  }
  return "We could not complete that request. Please try again.";
}

/**
 * The message to show for anything that was thrown.
 *
 * `ApiError` and `NetworkError` already carry a message a person can act
 * on. Anything else is a bug rather than a failure the server reported, so
 * the technical detail goes to the console and the person gets a plain
 * message.
 */
export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message;
  // Anything else is a bug rather than a failure the server reported, so the
  // technical detail goes to the console and the person gets a plain message.
  console.error("Unexpected error while talking to the API.", err);
  return fallback;
}

export const api = {
  // --- auth ---
  register: (body: {
    username: string;
    email: string;
    password: string;
    locale?: string;
  }) =>
    apiRequest<AuthUser>("/api/auth/register/", {
      method: "POST",
      body,
      auth: false,
    }),

  login: (username: string, password: string) =>
    apiRequest<{ access: string; refresh: string }>("/api/auth/token/", {
      method: "POST",
      body: { username, password },
      auth: false,
    }),

  me: () => apiRequest<AuthUser>("/api/auth/me/"),

  /**
   * Ask for a password reset link.
   *
   * The endpoint answers the same way whether or not an account exists for
   * the address, so the message is passed through as it is and the caller
   * shows it unchanged.
   */
  forgotPassword: (email: string) =>
    apiRequest<{ message: string }>("/api/auth/forgot-password/", {
      method: "POST",
      body: { email },
      auth: false,
    }),

  /**
   * Whether a reset link may still be used.
   *
   * The address comes back masked, so the page can say which account the
   * link is for without showing the whole address.
   */
  checkResetToken: (token: string) =>
    apiRequest<{ valid: boolean; email?: string }>(
      `/api/auth/reset-password/${token}/`,
      { auth: false },
    ),

  /** Set a new password with a reset link. */
  resetPassword: (token: string, newPassword: string) =>
    apiRequest<{ message: string }>(`/api/auth/reset-password/${token}/`, {
      method: "POST",
      body: { new_password: newPassword },
      auth: false,
    }),

  // --- trees ---
  listTrees: () =>
    apiRequest<{ results: Tree[] }>("/api/trees/").then((d) => d.results ?? []),

  createTree: (body: { name: string; description?: string }) =>
    apiRequest<Tree>("/api/trees/", { method: "POST", body }),

  getTree: (id: number) => apiRequest<Tree>(`/api/trees/${id}/`),

  updateTree: (id: number, body: Partial<Tree>) =>
    apiRequest<Tree>(`/api/trees/${id}/`, { method: "PATCH", body }),

  deleteTree: (id: number) =>
    apiRequest<void>(`/api/trees/${id}/`, { method: "DELETE" }),

  graph: (treeId: number) =>
    apiRequest<TreeGraph>(`/api/trees/${treeId}/graph/`),

  // --- people ---
  listPeople: (treeId: number) =>
    apiRequest<{ results: Person[] }>(`/api/trees/${treeId}/people/`).then(
      (d) => d.results ?? [],
    ),

  createPerson: (treeId: number, body: Record<string, unknown>) =>
    apiRequest<Person>("/api/people/", {
      method: "POST",
      body: { ...body, tree: treeId },
    }),

  updatePerson: (id: number, body: Record<string, unknown>) =>
    apiRequest<Person>(`/api/people/${id}/`, { method: "PATCH", body }),

  deletePerson: (id: number) =>
    apiRequest<void>(`/api/people/${id}/`, { method: "DELETE" }),

  toggleCollapse: (id: number) =>
    apiRequest<{ is_collapsed: boolean }>(
      `/api/people/${id}/toggle-collapse/`,
      { method: "POST" },
    ),

  // --- relationships ---
  addRelative: (
    treeId: number,
    body: {
      relation: "parent" | "child" | "sibling" | "spouse";
      anchor_id: number;
      relative_id?: number;
      new_person?: Record<string, unknown>;
      /**
       * A father and a mother who are added as the parents of the anchor
       * at once. They are married to each other, so the family is drawn
       * with one bus.
       */
      parents?: Array<Record<string, unknown>>;
      /**
       * A couple whose child is being added, when the other parent is not
       * known yet and a placeholder is made for them.
       */
      new_parents?: Array<Record<string, unknown>>;
      shared_parent_id?: number;
      relationship_type?: string;
      marriage_type?: string;
    },
  ) =>
    apiRequest<{
      anchor: Person;
      relative: Person;
      relation: string;
      /** True when the relative was already in the tree and was linked. */
      merged: boolean;
      /** The names of the people that were linked rather than created. */
      merged_names: string[];
      /** A message about what happened, for the user to read. */
      message: string;
    }>(`/api/trees/${treeId}/add-relative/`, { method: "POST", body }),

  deleteRelationship: (id: number) =>
    apiRequest<void>(`/api/relationships/${id}/`, { method: "DELETE" }),

  createMarriage: (
    treeId: number,
    body: {
      person_a: number;
      person_b: number;
      marriage_type?: string;
      start_year?: number;
    },
  ) =>
    apiRequest("/api/marriages/", {
      method: "POST",
      body: { ...body, tree: treeId },
    }),

  deleteMarriage: (id: number) =>
    apiRequest<void>(`/api/marriages/${id}/`, { method: "DELETE" }),

  // --- analysis ---
  findPath: (treeId: number, from: number, to: number) =>
    apiRequest<KinshipResult>(
      `/api/trees/${treeId}/path/?from=${from}&to=${to}`,
    ),

  duplicates: (treeId: number) =>
    apiRequest<{ results: DuplicateFlag[] }>(
      `/api/trees/${treeId}/duplicates/`,
    ).then((d) => d.results ?? []),

  digest: (treeId: number) =>
    apiRequest<Digest>(`/api/trees/${treeId}/digest/`),

  timeline: (treeId: number) =>
    apiRequest<{ events: TimelineEntry[] }>(
      `/api/trees/${treeId}/timeline/`,
    ).then((d) => d.events ?? []),

  mapPoints: (treeId: number) =>
    apiRequest<{ points: MapPoint[] }>(`/api/trees/${treeId}/map/`).then(
      (d) => d.points ?? [],
    ),

  searchPeople: (query: string) =>
    apiRequest<{
      results: Array<
        Pick<
          Person,
          "id" | "full_name" | "birth_label" | "death_label"
        > & { tree_id: number; tree_name: string }
      >;
    }>(`/api/search/people/?q=${encodeURIComponent(query)}`).then(
      (d) => d.results ?? [],
    ),

  // --- sharing ---
  members: (treeId: number) =>
    apiRequest<Member[]>(`/api/trees/${treeId}/members/`),

  addMember: (
    treeId: number,
    body: {
      user?: number;
      username?: string;
      email?: string;
      role: string;
      scope_person?: number | null;
    },
  ) =>
    apiRequest<Member>(`/api/trees/${treeId}/members/`, {
      method: "POST",
      body,
    }),

  removeMember: (treeId: number, memberId: number) =>
    apiRequest<void>(`/api/trees/${treeId}/members/`, {
      method: "DELETE",
      body: { member_id: memberId },
    }),

  invites: (treeId: number) =>
    apiRequest<Invite[]>(`/api/trees/${treeId}/invites/`),

  createInvite: (
    treeId: number,
    body: {
      role: string;
      scope_person?: number | null;
      max_uses?: number | null;
      expires_at?: string | null;
    },
  ) =>
    apiRequest<Invite>(`/api/trees/${treeId}/invites/`, {
      method: "POST",
      body,
    }),

  revokeInvite: (treeId: number, inviteId: number) =>
    apiRequest<void>(`/api/trees/${treeId}/members/`, {
      method: "DELETE",
      body: { invite_id: inviteId },
    }),

  acceptInvite: (token: string) =>
    apiRequest<{ tree: { id: number; name: string }; role: string }>(
      `/api/invite/${token}/accept/`,
      { method: "POST" },
    ),

  previewInvite: (token: string) =>
    apiRequest<{ tree_name: string; role: string; usable: boolean }>(
      `/api/invite/${token}/preview/`,
      { auth: false },
    ),

  // --- life events ---
  lifeEvents: (personId: number) =>
    apiRequest<LifeEvent[]>(`/api/people/${personId}/events/`),

  createLifeEvent: (body: Record<string, unknown>) =>
    apiRequest<LifeEvent>("/api/events/", { method: "POST", body }),

  deleteLifeEvent: (id: number) =>
    apiRequest<void>(`/api/events/${id}/`, { method: "DELETE" }),
};

/**
 * The fixed account the app signs in with while it is being tested.
 *
 * The same values are used by `python manage.py create_test_user`, which
 * creates or resets the account and makes sure it owns a tree.
 */
const TEST_USERNAME = "testuser";
const TEST_PASSWORD = "TestTree!2024";

/**
 * True when the development-only auto sign-in is switched on.
 *
 * The flag is read from the environment at build time, so it is inlined
 * into the client bundle. It is off unless it is exactly "1".
 */
export function isUnifiedUserEnabled(): boolean {
  return process.env.NEXT_PUBLIC_UNIFIED_USER === "1";
}

/**
 * Sign in as the fixed test account and put the session in the store.
 *
 * This is a development convenience only. It does nothing at all unless
 * `NEXT_PUBLIC_UNIFIED_USER` is set to "1" at build time.
 *
 * HOW TO RESTORE NORMAL SIGN-IN
 * -----------------------------
 * Delete `NEXT_PUBLIC_UNIFIED_USER` from `frontend/.env.local` (or set it
 * to anything other than "1") and rebuild or restart the dev server. The
 * sign-in and sign-up form in `frontend/src/app/login/page.tsx` is
 * untouched and becomes the only way into the app again. Nothing else has
 * to change: the bypass lives only in this helper and in the three places
 * that call it, and all three check `isUnifiedUserEnabled()` first.
 */
export async function ensureTestSession(): Promise<void> {
  if (!isUnifiedUserEnabled()) return;

  const tokens = await api.login(TEST_USERNAME, TEST_PASSWORD);
  setTokens(tokens.access, tokens.refresh);
  const profile = await api.me();
  useAppStore.getState().setSession(tokens.access, profile);
}
