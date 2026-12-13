import { api } from "@/components/pnl/format";
import type {
  Cycle,
  Draft,
  IssuesResponse,
  Label,
  LinearCardData,
  LinearIssue,
  LinearSettings,
  LinearStatus,
  Picked,
  Project,
  SearchResult,
  Team,
  User,
} from "./types";

// Typed calls to Harbor's /api/linear. While Linear isn't connected, pickers
// return connected:false and writes throw a 409 "linear_not_connected".

export const getStatus = (signal?: AbortSignal) => api<LinearStatus>("/api/linear/status", { signal });
export const connect = () => api<LinearStatus>("/api/linear/connect", { method: "POST" });
export async function disconnect() {
  const res = await fetch("/api/linear/disconnect", { method: "POST" });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
}

export const teams = () => api<Picked<Team>>("/api/linear/teams");
export const projects = (team: string) => api<Picked<Project>>(`/api/linear/projects?team=${encodeURIComponent(team)}`);
export const labels = (team: string) => api<Picked<Label>>(`/api/linear/labels?team=${encodeURIComponent(team)}`);
export const users = () => api<Picked<User>>("/api/linear/users");
export const cycles = (team: string) => api<Picked<Cycle>>(`/api/linear/cycles?team=${encodeURIComponent(team)}`);

export const search = (q: string, scope: string, signal?: AbortSignal) =>
  api<Picked<SearchResult>>(`/api/linear/search?q=${encodeURIComponent(q)}&scope=${scope}`, { signal });

export const draft = (feedbackIds: string[]) => api<Draft>("/api/linear/draft", { method: "POST", json: { feedbackIds } });

export interface CreateBody {
  feedbackIds: string[];
  title: string;
  description: string;
  teamId: string;
  projectId: string;
  priority: number;
  assigneeId: string;
  cycleId: string;
  labelIds: string[];
  thenBacklog: boolean;
}

export const createIssue = (body: CreateBody) => api<LinearIssue>("/api/linear/issues", { method: "POST", json: body });

export const link = (feedbackIds: string[], issue: string) =>
  api<LinearIssue>("/api/linear/links", { method: "POST", json: { feedbackIds, issue } });

export async function unlink(feedbackIds: string[], issueId: string) {
  const res = await fetch("/api/linear/links", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ feedbackIds, issueId }),
  });
  if (!res.ok && res.status !== 204) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || `Request failed (${res.status})`);
  }
}

export const issues = (q: { project?: string; state?: string }, signal?: AbortSignal) => {
  const qs = new URLSearchParams();
  if (q.project) qs.set("project", q.project);
  if (q.state) qs.set("state", q.state);
  return api<IssuesResponse>(`/api/linear/issues?${qs}`, { signal });
};

export const card = (feedbackId: string, signal?: AbortSignal) =>
  api<LinearCardData>(`/api/linear/feedback/${encodeURIComponent(feedbackId)}`, { signal });

export const getSettings = () => api<LinearSettings>("/api/linear/settings");
export const saveSettings = (s: Pick<LinearSettings, "defaults" | "mapping">) =>
  api<LinearSettings>("/api/linear/settings", { method: "PUT", json: s });

// linearError reads a caught error: not connected reads as a sentence.
export function linearError(e: unknown, fallback: string): string {
  if (!(e instanceof Error)) return fallback;
  if (e.message === "linear_not_connected") return "Linear isn’t connected. Connect it in Feedback settings.";
  if (e.message === "ogen_unavailable") return "Ogen is unreachable. Try again in a moment.";
  return e.message;
}

export const PRIORITY_LABEL = ["No priority", "Urgent", "High", "Medium", "Low"];

// The Linear state types, in workflow order.
export const STATE_LABEL: Record<string, string> = {
  triage: "Triage",
  backlog: "Backlog",
  unstarted: "Todo",
  started: "In progress",
  completed: "Done",
  canceled: "Canceled",
};

export const STATE_TONE: Record<string, string> = {
  triage: "bg-neutral-400/20 text-secondary-foreground",
  backlog: "bg-neutral-400/20 text-secondary-foreground",
  unstarted: "bg-neutral-400/20 text-secondary-foreground",
  started: "bg-amber-500/15 text-amber-800",
  completed: "bg-indigo-500/15 text-indigo-800",
  canceled: "bg-red-500/12 text-red-800",
};

// ago reads a time as "12 s ago", "5 min ago", "3 h ago" or "2 d ago".
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
