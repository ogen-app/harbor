import { HttpError } from "@/components/pnl/format";
import type {
  Broadcast,
  BroadcastInput,
  BroadcastReport,
  BroadcastReview,
  EmailImage,
  Page,
  Recipient,
  Record_,
  Release,
  RenderedEmail,
  SavedBlock,
  SavedBlockInput,
  ScheduleResult,
  SentEmail,
  SentEmailDetail,
  SentFilter,
} from "./types";

// Typed calls to Harbor's broadcast routes. Errors throw HttpError with the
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

// unwrap reads a detail answer: the record's fields beside `available`, or
// the reason it's unavailable, which the caller shows as its load error.
function unwrap<T>(r: Record_<T>): T {
  if (!r.available) throw new Error(r.error || "Ogen’s marketing service is unreachable");
  return r;
}

const id = encodeURIComponent;

export function listBroadcasts(opts: { status?: string[]; q?: string; pageToken?: string } = {}, signal?: AbortSignal) {
  const qs = new URLSearchParams({ pageSize: "200" });
  if (opts.status?.length) qs.set("status", opts.status.join(","));
  if (opts.q) qs.set("q", opts.q);
  if (opts.pageToken) qs.set("pageToken", opts.pageToken);
  return request<Page<Broadcast>>(`/api/marketing/broadcasts?${qs}`, { signal });
}

// listAllBroadcasts follows the cursor to the end: there are tens of
// broadcasts, and the list counts and filters all of them.
export async function listAllBroadcasts(opts: { status?: string[] } = {}, signal?: AbortSignal): Promise<Page<Broadcast>> {
  const items: Broadcast[] = [];
  let token = "";
  do {
    const page = await listBroadcasts({ ...opts, pageToken: token || undefined }, signal);
    if (!page.available) return { ...page, items: [] };
    items.push(...page.items);
    token = page.nextPageToken;
  } while (token);
  return { available: true, items, nextPageToken: "" };
}

export async function getBroadcast(broadcastId: string, signal?: AbortSignal) {
  return unwrap(await request<Record_<Broadcast>>(`/api/marketing/broadcasts/${id(broadcastId)}`, { signal }));
}

export function createBroadcast(b: Partial<BroadcastInput>) {
  return request<Broadcast>("/api/marketing/broadcasts", { method: "POST", json: b });
}

export function updateBroadcast(broadcastId: string, b: BroadcastInput, signal?: AbortSignal) {
  return request<Broadcast>(`/api/marketing/broadcasts/${id(broadcastId)}`, { method: "PUT", json: b, signal });
}

export function deleteBroadcast(broadcastId: string) {
  return request<void>(`/api/marketing/broadcasts/${id(broadcastId)}`, { method: "DELETE" });
}

// PreviewInput lays unsaved fields over the saved broadcast; a field left out
// keeps the saved value.
export interface PreviewInput {
  id?: string;
  content?: unknown;
  subject?: string;
  previewText?: string;
  topic?: string;
  contactId?: string;
}

export function previewBroadcast(p: PreviewInput, signal?: AbortSignal) {
  return request<RenderedEmail>("/api/marketing/broadcasts/preview", { method: "POST", json: p, signal });
}

export async function reviewBroadcast(broadcastId: string, signal?: AbortSignal) {
  return unwrap(await request<Record_<BroadcastReview>>(`/api/marketing/broadcasts/${id(broadcastId)}/review`, { signal }));
}

export function sendTest(broadcastId: string, emails: string[], contactId?: string) {
  return request<{ queued: number }>(`/api/marketing/broadcasts/${id(broadcastId)}/test`, {
    method: "POST",
    json: { emails, contactId },
  });
}

// scheduleBroadcast schedules for sendAt (ISO), or sends now when it's null.
export function scheduleBroadcast(broadcastId: string, sendAt: string | null) {
  return request<ScheduleResult>(`/api/marketing/broadcasts/${id(broadcastId)}/schedule`, { method: "POST", json: { sendAt } });
}

export function cancelBroadcast(broadcastId: string) {
  return request<Broadcast>(`/api/marketing/broadcasts/${id(broadcastId)}/cancel`, { method: "POST" });
}

export function stopBroadcast(broadcastId: string) {
  return request<Broadcast>(`/api/marketing/broadcasts/${id(broadcastId)}/stop`, { method: "POST" });
}

export async function getReport(broadcastId: string, signal?: AbortSignal) {
  return unwrap(await request<Record_<BroadcastReport>>(`/api/marketing/broadcasts/${id(broadcastId)}/report`, { signal }));
}

export function listRecipients(
  broadcastId: string,
  opts: { q?: string; status?: string[]; pageToken?: string; pageSize?: number } = {},
  signal?: AbortSignal,
) {
  const qs = new URLSearchParams({ pageSize: String(opts.pageSize ?? 50) });
  if (opts.q) qs.set("q", opts.q);
  if (opts.status?.length) qs.set("status", opts.status.join(","));
  if (opts.pageToken) qs.set("pageToken", opts.pageToken);
  return request<Page<Recipient>>(`/api/marketing/broadcasts/${id(broadcastId)}/recipients?${qs}`, { signal });
}

export function listReleases(signal?: AbortSignal) {
  return request<Page<Release>>("/api/marketing/releases", { signal });
}

export function createFromRelease(number: number, audienceId?: string, topic?: string) {
  return request<Broadcast>("/api/marketing/broadcasts/from-release", {
    method: "POST",
    json: { number, audienceId, topic },
  });
}

export function listImages(pageToken?: string, signal?: AbortSignal) {
  const qs = new URLSearchParams({ pageSize: "100" });
  if (pageToken) qs.set("pageToken", pageToken);
  return request<Page<EmailImage>>(`/api/marketing/images?${qs}`, { signal });
}

export function uploadImage(file: File, alt = "") {
  const form = new FormData();
  form.append("file", file);
  if (alt) form.append("alt", alt);
  return request<EmailImage>("/api/marketing/images", { method: "POST", body: form });
}

export function listSavedBlocks(signal?: AbortSignal) {
  return request<Page<SavedBlock>>("/api/marketing/saved-blocks", { signal });
}

export function createSavedBlock(b: SavedBlockInput) {
  return request<SavedBlock>("/api/marketing/saved-blocks", { method: "POST", json: b });
}

export function updateSavedBlock(blockId: string, b: SavedBlockInput) {
  return request<SavedBlock>(`/api/marketing/saved-blocks/${id(blockId)}`, { method: "PUT", json: b });
}

export function deleteSavedBlock(blockId: string) {
  return request<void>(`/api/marketing/saved-blocks/${id(blockId)}`, { method: "DELETE" });
}

export function listSent(f: SentFilter, pageToken?: string, signal?: AbortSignal) {
  const qs = new URLSearchParams({ pageSize: "50" });
  if (f.source) qs.set("source", f.source);
  if (f.broadcast) qs.set("broadcast", f.broadcast);
  if (f.topic) qs.set("topic", f.topic);
  if (f.status?.length) qs.set("status", f.status.join(","));
  if (f.from) qs.set("from", f.from);
  if (f.to) qs.set("to", f.to);
  if (f.recipient) qs.set("recipient", f.recipient);
  if (pageToken) qs.set("pageToken", pageToken);
  return request<Page<SentEmail>>(`/api/marketing/sent?${qs}`, { signal });
}

export async function getSent(emailId: string, signal?: AbortSignal) {
  return unwrap(await request<Record_<SentEmailDetail>>(`/api/marketing/sent/${id(emailId)}`, { signal }));
}
