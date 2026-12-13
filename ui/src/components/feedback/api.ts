import { api } from "@/components/pnl/format";
import type {
  Admin,
  AttachmentURL,
  BulkResult,
  CountsResponse,
  FeedbackDetail,
  FeedbackFilter,
  FeedbackLinks,
  FeedbackSettings,
  FeedbackSort,
  FeedbackStatus,
  FeedbackSummary,
  InsightsResponse,
  ListResponse,
  Message,
  MessageResult,
  ReplyTemplate,
} from "./types";

// Typed calls to Harbor's /api/feedback. Errors throw HttpError with the
// server's message (a 422 names what was wrong; a 503 is "ogen_unavailable").

export const EMPTY_FILTER: FeedbackFilter = {
  types: [],
  sources: [],
  tenant: "",
  tiers: [],
  groups: [],
  assignee: "",
  hasIssue: "",
  issueKey: "",
  hasAttachments: "",
  ratingMin: "",
  tags: [],
  q: "",
  since: "",
};

// filterQuery renders a filter as the list and counts query.
export function filterQuery(f: FeedbackFilter): URLSearchParams {
  const qs = new URLSearchParams();
  for (const v of f.types) qs.append("type", v);
  for (const v of f.sources) qs.append("source", v);
  if (f.tenant) qs.set("tenant", f.tenant);
  for (const v of f.tiers) qs.append("tier", v);
  for (const v of f.groups) qs.append("group", v);
  if (f.assignee) qs.set("assignee", f.assignee);
  if (f.hasIssue) qs.set("hasIssue", f.hasIssue);
  if (f.issueKey) qs.set("issueKey", f.issueKey);
  if (f.hasAttachments) qs.set("hasAttachments", f.hasAttachments);
  if (f.ratingMin) qs.set("ratingMin", f.ratingMin);
  for (const v of f.tags) qs.append("tag", v);
  if (f.q) qs.set("q", f.q);
  if (f.since) qs.set("from", sinceTime(f.since));
  return qs;
}

// sinceTime reads a "received since" date (YYYY-MM-DD) as the start of that
// day in UTC; a full time passes through.
export function sinceTime(since: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(since) ? `${since}T00:00:00Z` : since;
}

export function listFeedback(
  f: FeedbackFilter,
  opts: { statuses: FeedbackStatus[]; sort: FeedbackSort; pageSize?: number; pageToken?: string },
  signal?: AbortSignal,
) {
  const qs = filterQuery(f);
  for (const s of opts.statuses) qs.append("status", s);
  qs.set("sort", opts.sort);
  qs.set("pageSize", String(opts.pageSize ?? 50));
  if (opts.pageToken) qs.set("pageToken", opts.pageToken);
  return api<ListResponse>(`/api/feedback?${qs}`, { signal });
}

export function countFeedback(f: FeedbackFilter, signal?: AbortSignal) {
  return api<CountsResponse>(`/api/feedback/counts?${filterQuery(f)}`, { signal });
}

export function getFeedback(ref: string, signal?: AbortSignal) {
  return api<FeedbackDetail>(`/api/feedback/${encodeURIComponent(ref)}`, { signal });
}

// Ogen takes at most this many ids in one write.
export const MAX_IDS = 100;

// inBatches runs a bulk write over ids in batches of MAX_IDS, one after
// another, and merges what each changed and skipped.
async function inBatches(ids: string[], write: (batch: string[]) => Promise<BulkResult>): Promise<BulkResult> {
  const out: BulkResult = { updated: [], skipped: [] };
  for (let i = 0; i < ids.length; i += MAX_IDS) {
    const r = await write(ids.slice(i, i + MAX_IDS));
    out.updated.push(...r.updated);
    out.skipped.push(...r.skipped);
    if (r.root) out.root = r.root;
  }
  return out;
}

export function setStatus(body: {
  ids: string[];
  status: FeedbackStatus;
  reason?: string;
  message?: string;
  notify: boolean;
}) {
  return inBatches(body.ids, (ids) => setStatusOnce({ ...body, ids }));
}

function setStatusOnce(body: {
  ids: string[];
  status: FeedbackStatus;
  reason?: string;
  message?: string;
  notify: boolean;
}) {
  return api<BulkResult>("/api/feedback/status", { method: "POST", json: body });
}

export function markDuplicate(body: { ids: string[]; originalId: string; notify: boolean }) {
  return inBatches(body.ids, (ids) =>
    api<BulkResult>("/api/feedback/duplicate", { method: "POST", json: { ...body, ids } }),
  );
}

export function assign(ids: string[], assigneeEmail: string) {
  return inBatches(ids, (batch) =>
    api<BulkResult>("/api/feedback/assign", { method: "POST", json: { ids: batch, assigneeEmail } }),
  );
}

// Tag writes replace an item's whole tag list, so two in flight could land out
// of order and the older list win. Writes to one item queue behind each other,
// whoever sends them.
const tagWrites = new Map<string, Promise<unknown>>();

export function setTags(id: string, tags: string[]) {
  const prev = tagWrites.get(id) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(() =>
      api<FeedbackSummary>(`/api/feedback/${encodeURIComponent(id)}/tags`, {
        method: "PUT",
        json: { tags },
      }),
    );
  tagWrites.set(id, next);
  const done = () => {
    if (tagWrites.get(id) === next) tagWrites.delete(id);
  };
  next.then(done, done);
  return next;
}

export function addMessage(
  id: string,
  body: { body: string; internal: boolean; nextStatus?: string; reason?: string; notify: boolean },
) {
  return api<MessageResult>(`/api/feedback/${encodeURIComponent(id)}/messages`, {
    method: "POST",
    json: body,
  });
}

export function editMessage(id: string, body: string) {
  return api<Message>(`/api/feedback/messages/${encodeURIComponent(id)}`, {
    method: "PATCH",
    json: { body },
  });
}

export function attachmentURL(id: string) {
  return api<AttachmentURL>(`/api/feedback/attachments/${encodeURIComponent(id)}/url`);
}

export function getInsights(
  q: { from?: string; to?: string; groups?: string[]; types?: string[] },
  signal?: AbortSignal,
) {
  const qs = new URLSearchParams();
  if (q.from) qs.set("from", q.from);
  if (q.to) qs.set("to", q.to);
  for (const g of q.groups ?? []) qs.append("group", g);
  for (const t of q.types ?? []) qs.append("type", t);
  return api<InsightsResponse>(`/api/feedback/insights?${qs}`, { signal });
}

export function getSettings(signal?: AbortSignal) {
  return api<FeedbackSettings>("/api/feedback/settings", { signal });
}

export function updateSettings(s: FeedbackSettings) {
  return api<FeedbackSettings>("/api/feedback/settings", { method: "PUT", json: s });
}

export function listAdmins(signal?: AbortSignal) {
  return api<Admin[]>("/api/feedback/admins", { signal });
}

export function getLinks(signal?: AbortSignal) {
  return api<FeedbackLinks>("/api/feedback/config", { signal });
}

export function listTemplates(signal?: AbortSignal) {
  return api<ReplyTemplate[]>("/api/feedback/templates", { signal });
}

export function createTemplate(t: { title: string; body: string }) {
  return api<ReplyTemplate>("/api/feedback/templates", { method: "POST", json: t });
}

export function updateTemplate(id: string, t: { title: string; body: string; position: number }) {
  return api<ReplyTemplate>(`/api/feedback/templates/${encodeURIComponent(id)}`, {
    method: "PUT",
    json: t,
  });
}

export async function deleteTemplate(id: string) {
  const res = await fetch(`/api/feedback/templates/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok && res.status !== 204) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || `Request failed (${res.status})`);
  }
}

// errorMessage reads a caught error for a toast or an inline line.
export function errorMessage(e: unknown, fallback: string): string {
  if (e instanceof Error) {
    return e.message === "ogen_unavailable" ? "Ogen is unreachable. Try again in a moment." : e.message;
  }
  return fallback;
}
