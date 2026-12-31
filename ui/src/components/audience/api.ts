import { HttpError } from "@/components/pnl/format";
import type {
  Audience,
  AudiencesResponse,
  Condition,
  Contact,
  ContactDetail,
  ContactsResponse,
  CountResponse,
  ImportCommit,
  ImportMapping,
  ImportPreparation,
  ImportResult,
  ImportReview,
  Preview,
  Rules,
  SuppressionsResponse,
  Topic,
  TopicsResponse,
} from "./types";

// Typed calls to Harbor's /api/marketing. Errors throw HttpError with the
// server's message; a 503 means Ogen is unreachable.

async function request<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(url, {
    ...rest,
    headers: json !== undefined ? { "Content-Type": "application/json", ...rest.headers } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new HttpError(body?.error || `Request failed (${res.status})`, res.status, body);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function errorMessage(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

// ContactQuery is what the Contacts tab filters by.
export interface ContactQuery {
  conditions: Condition[];
  q: string;
  audience: string;
}

export function contactQueryString(q: ContactQuery): URLSearchParams {
  const qs = new URLSearchParams();
  if (q.conditions.length > 0) qs.set("filters", JSON.stringify(q.conditions));
  if (q.q) qs.set("q", q.q);
  if (q.audience) qs.set("audience", q.audience);
  return qs;
}

export function listContacts(q: ContactQuery, opts: { pageSize?: number; pageToken?: string }, signal?: AbortSignal) {
  const qs = contactQueryString(q);
  qs.set("pageSize", String(opts.pageSize ?? 50));
  if (opts.pageToken) qs.set("pageToken", opts.pageToken);
  return request<ContactsResponse>(`/api/marketing/contacts?${qs}`, { signal });
}

export function countContacts(q: ContactQuery, signal?: AbortSignal) {
  return request<CountResponse>(`/api/marketing/contacts/count?${contactQueryString(q)}`, { signal });
}

// unwrap reads a detail answer: the record's fields beside `available`, or
// the reason it's unavailable, which the caller shows as its load error.
function unwrap<T>(r: T & { available: boolean; error?: string }): T {
  if (!r.available) throw new Error(r.error || "Ogen’s marketing service is unreachable");
  return r;
}

export async function getContact(id: string, signal?: AbortSignal) {
  return unwrap(
    await request<ContactDetail & { available: boolean; error?: string }>(`/api/marketing/contacts/${encodeURIComponent(id)}`, {
      signal,
    }),
  );
}

export function updateContactTopics(id: string, topics: Record<string, boolean>) {
  return request<Contact>(`/api/marketing/contacts/${encodeURIComponent(id)}/topics`, { method: "PUT", json: { topics } });
}

export function setWeeklyReport(id: string, tenantId: string, on: boolean) {
  return request<Contact>(`/api/marketing/contacts/${encodeURIComponent(id)}/weekly-report`, {
    method: "PUT",
    json: { tenantId, on },
  });
}

export function unsubscribeFromAll(id: string) {
  return request<Contact>(`/api/marketing/contacts/${encodeURIComponent(id)}/unsubscribe-all`, { method: "POST" });
}

export function addToList(listId: string, contactIds: string[]) {
  return request<{ added: number }>(`/api/marketing/lists/${encodeURIComponent(listId)}/contacts`, {
    method: "POST",
    json: { contactIds },
  });
}

export function removeFromList(listId: string, contactIds: string[]) {
  return request<{ removed: number }>(`/api/marketing/lists/${encodeURIComponent(listId)}/contacts`, {
    method: "DELETE",
    json: { contactIds },
  });
}

export function listTopics(signal?: AbortSignal) {
  return request<TopicsResponse>("/api/marketing/topics", { signal });
}

export interface TopicInput {
  key?: string;
  name: string;
  description: string;
  subscribeNew?: boolean;
  position?: number;
}

export function createTopic(t: TopicInput) {
  return request<Topic>("/api/marketing/topics", { method: "POST", json: t });
}

export function updateTopic(key: string, t: TopicInput) {
  return request<Topic>(`/api/marketing/topics/${encodeURIComponent(key)}`, { method: "PUT", json: t });
}

export function archiveTopic(key: string) {
  return request<Topic>(`/api/marketing/topics/${encodeURIComponent(key)}`, { method: "DELETE" });
}

export function listSuppressions(opts: { q?: string; scope?: string; pageToken?: string }, signal?: AbortSignal) {
  const qs = new URLSearchParams();
  if (opts.q) qs.set("q", opts.q);
  if (opts.scope) qs.set("scope", opts.scope);
  if (opts.pageToken) qs.set("pageToken", opts.pageToken);
  return request<SuppressionsResponse>(`/api/marketing/suppressions?${qs}`, { signal });
}

export function deleteSuppression(id: string) {
  return request<void>(`/api/marketing/suppressions/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function listAudiences(signal?: AbortSignal) {
  return request<AudiencesResponse>("/api/marketing/audiences", { signal });
}

export async function getAudience(id: string, signal?: AbortSignal) {
  return unwrap(
    await request<Audience & { available: boolean; error?: string }>(`/api/marketing/audiences/${encodeURIComponent(id)}`, { signal }),
  );
}

export interface AudienceInput {
  name: string;
  kind?: "list" | "segment";
  rules?: Rules | null;
  groupId?: string;
}

export function createAudience(a: AudienceInput) {
  return request<Audience>("/api/marketing/audiences", { method: "POST", json: a });
}

export function updateAudience(id: string, a: AudienceInput) {
  return request<Audience>(`/api/marketing/audiences/${encodeURIComponent(id)}`, { method: "PUT", json: a });
}

export function deleteAudience(id: string) {
  return request<void>(`/api/marketing/audiences/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function previewAudience(target: { rules: Rules } | { audienceId: string }, signal?: AbortSignal) {
  return request<Preview>("/api/marketing/audiences/preview", { method: "POST", json: target, signal });
}

// The import calls send the file each time: Ogen keeps nothing between steps.
function importForm(file: File, options?: unknown): FormData {
  const form = new FormData();
  form.append("file", file);
  if (options !== undefined) form.append("options", JSON.stringify(options));
  return form;
}

export function prepareImport(file: File) {
  return request<ImportPreparation>("/api/marketing/imports/prepare", { method: "POST", body: importForm(file) });
}

export function reviewImport(file: File, mapping: ImportMapping) {
  return request<ImportReview>("/api/marketing/imports/review", { method: "POST", body: importForm(file, { mapping }) });
}

export function commitImport(file: File, commit: ImportCommit) {
  return request<ImportResult>("/api/marketing/imports/commit", { method: "POST", body: importForm(file, commit) });
}
