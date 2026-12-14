/**
 * Thin API client for the GenTree Django backend.
 * Tokens are kept in localStorage and refreshed transparently on 401.
 */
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
  if (typeof window !== "undefined") {
    throw new Error(
      "NEXT_PUBLIC_API_URL was not set at build time. " +
        "Set it before building so the API URL is inlined into the client bundle.",
    );
  }
  return "http://127.0.0.1:8000";
})();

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

async function refreshAccessToken(): Promise<boolean> {
  const refresh = getRefreshToken();
  if (!refresh) return false;
  try {
    const response = await fetch(`${API_BASE}/api/auth/token/refresh/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh }),
    });
    if (!response.ok) return false;
    const data = (await response.json()) as { access: string };
    setTokens(data.access);
    return true;
  } catch {
    return false;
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

  const response = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: finalHeaders,
    body: payload,
  });

  if (response.status === 401 && auth && !_retry) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      return apiRequest<T>(path, { ...options, _retry: true });
    }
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
      data = text;
    }
  }

  if (!response.ok) {
    const message =
      typeof data === "object" && data !== null && "detail" in data
        ? String((data as { detail: string }).detail)
        : `Request failed with status ${response.status}`;
    throw new ApiError(response.status, message, data);
  }

  return data as T;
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
      shared_parent_id?: number;
      relationship_type?: string;
      marriage_type?: string;
    },
  ) =>
    apiRequest<{ anchor: Person; relative: Person; relation: string }>(
      `/api/trees/${treeId}/add-relative/`,
      { method: "POST", body },
    ),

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

export { API_BASE };
