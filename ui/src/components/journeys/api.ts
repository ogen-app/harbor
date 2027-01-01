import { HttpError } from "@/components/pnl/format";
import type { EmailTemplate, Journey, JourneyDetail, JourneyPerson, JourneyStep, JourneyVersion, Page, PersonState } from "./types";

// Typed calls to Harbor's journey routes. Errors throw HttpError with the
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
  return (await res.json()) as T;
}

const id = encodeURIComponent;

export function listJourneys(signal?: AbortSignal) {
  return request<Page<Journey>>("/api/marketing/journeys", { signal });
}

export async function getJourney(journeyId: string, signal?: AbortSignal): Promise<JourneyDetail> {
  const r = await request<({ available: true } & JourneyDetail) | { available: false; error?: string }>(`/api/marketing/journeys/${id(journeyId)}`, {
    signal,
  });
  if (!r.available) throw new Error(r.error || "Ogen’s marketing service is unreachable");
  return r;
}

export function createJourney(j: { key: string; name: string; description: string; trigger: string }) {
  return request<Journey>("/api/marketing/journeys", { method: "POST", json: j });
}

// saveVersion saves steps as the next version. baseVersion is the version the
// edit started from, so two editors don't overwrite each other.
export function saveVersion(journeyId: string, v: { steps: JourneyStep[]; baseVersion: number; name?: string; description?: string }) {
  return request<Journey>(`/api/marketing/journeys/${id(journeyId)}/versions`, { method: "POST", json: v });
}

export function setStatus(journeyId: string, status: "live" | "paused" | "archived") {
  return request<Journey>(`/api/marketing/journeys/${id(journeyId)}/status`, { method: "POST", json: { status } });
}

export function listVersions(journeyId: string, signal?: AbortSignal) {
  return request<Page<JourneyVersion>>(`/api/marketing/journeys/${id(journeyId)}/versions`, { signal });
}

export function listPeople(journeyId: string, opts: { state?: PersonState | ""; pageToken?: string } = {}, signal?: AbortSignal) {
  const qs = new URLSearchParams({ pageSize: "100" });
  if (opts.state) qs.set("state", opts.state);
  if (opts.pageToken) qs.set("pageToken", opts.pageToken);
  return request<Page<JourneyPerson>>(`/api/marketing/journeys/${id(journeyId)}/people?${qs}`, { signal });
}

// listTemplates reads the email templates a step can send.
export async function listTemplates(signal?: AbortSignal): Promise<{ available: boolean; templates: EmailTemplate[] }> {
  const r = await request<{ available: boolean; templates: EmailTemplate[] }>("/api/email-templates", { signal });
  return { available: r.available, templates: r.templates ?? [] };
}
