/** Shared domain types mirroring the Django API payloads. */

export type Gender = "M" | "F" | "O" | "U";

export type DatePrecision =
  | "exact"
  | "month"
  | "decade"
  | "year"
  | "about"
  | "before"
  | "after"
  | "unknown";

export type RelationshipType =
  | "biological"
  | "adopted"
  | "step"
  | "foster"
  | "unknown";

export type MarriageType =
  | "marriage"
  | "partnership"
  | "engagement"
  | "separation"
  | "divorce"
  | "affairs";

export type LayoutMode = "topdown" | "radial" | "timeline";

export type Role = "owner" | "editor" | "viewer";

export interface Tree {
  id: number;
  name: string;
  description: string;
  owner: number;
  owner_username: string;
  member_count?: number;
  created_at?: string;
  updated_at?: string;
}

export interface Person {
  id: number;
  full_name: string;
  nickname: string;
  gender: Gender;
  birth_year: number | null;
  death_year: number | null;
  birth_date: string | null;
  death_date: string | null;
  birth_precision: DatePrecision;
  death_precision: DatePrecision;
  birth_label: string;
  death_label: string;
  birthplace: string;
  residence: string;
  photo: string | null;
  bio: string;
  is_collapsed: boolean;
}

export interface Relationship {
  id: number;
  parent: number;
  child: number;
  type: RelationshipType;
  start_year: number | null;
  end_year: number | null;
}

export interface Marriage {
  id: number;
  person_a: number;
  person_b: number;
  type: MarriageType;
  start_year: number | null;
  end_year: number | null;
  place: string;
}

export interface TreeGraph {
  tree: { id: number; name: string; description: string };
  people: Person[];
  relationships: Relationship[];
  marriages: Marriage[];
}

export interface KinshipResult {
  found: boolean;
  path: number[];
  path_length: number | null;
  title: string | null;
  relationship: string | null;
  up: number | null;
  down: number | null;
  turning_index?: number;
  people?: Record<string, { id: number; full_name: string }>;
}

export interface DigestEntry {
  kind: "birthday" | "anniversary" | "memorial" | "milestone";
  person_id: number;
  person_name: string;
  date: string;
  label: string;
  detail: string;
}

export interface Digest {
  today: string;
  entries: DigestEntry[];
}

export interface TimelineEntry {
  kind: "birth" | "death" | "marriage" | "milestone";
  year: number | null;
  date: string | null;
  label: string;
  person_id: number;
  person_name: string;
  precision: string;
}

export interface MapPoint {
  person_id: number;
  person_name: string;
  kind: "birth" | "residence" | "burial";
  label: string;
  lat: number;
  lng: number;
  year: number | null;
}

export interface DuplicateFlag {
  person_a: { id: number; full_name: string; birth_year: number | null };
  person_b: { id: number; full_name: string; birth_year: number | null };
  similarity: number;
  year_gap: number;
  reason: string;
}

export interface Member {
  id: number;
  user: number;
  username: string;
  email?: string;
  role: Role;
  scope_person: number | null;
  scope_person_name?: string | null;
}

export interface Invite {
  id: number;
  token: string;
  role: Role;
  scope_person: number | null;
  expires_at: string | null;
  revoked: boolean;
  max_uses: number | null;
  use_count: number;
  usable: boolean;
}

export interface LifeEvent {
  id: number;
  person: number;
  category: string;
  title: string;
  description: string;
  event_date: string | null;
  event_year: number | null;
  precision: DatePrecision;
  place: string;
}

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  locale: string;
  first_name: string;
  last_name: string;
  is_superuser: boolean;
}
