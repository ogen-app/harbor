import type { FeedbackSource, FeedbackStatus, FeedbackType, RejectReason } from "./types";

// Words and colours the feedback screens share.

export const STATUS_LABEL: Record<FeedbackStatus, string> = {
  new: "New",
  in_review: "In review",
  backlog: "Backlog",
  in_development: "In development",
  done: "Done",
  rejected: "Rejected",
  duplicate: "Duplicate",
};

// Pill colours per status: neutral while open and unclaimed, blue while being
// worked on, green when done, muted when closed otherwise.
export const STATUS_TONE: Record<FeedbackStatus, string> = {
  new: "bg-foreground text-primary",
  in_review: "bg-sky-500/15 text-sky-800",
  backlog: "bg-neutral-400/20 text-secondary-foreground",
  in_development: "bg-indigo-500/15 text-indigo-800",
  done: "bg-emerald-500/15 text-emerald-800",
  rejected: "bg-red-500/12 text-red-800",
  duplicate: "bg-neutral-400/15 text-tertiary-foreground",
};

export const OPEN_STATUSES: FeedbackStatus[] = ["new", "in_review", "backlog", "in_development"];

// The status menu, in the order its 1–6 keys pick them. Ogen tells the tester
// about Backlog and In development in the app, and about Done and Rejected by
// email too; Done and Rejected open a dialog first, Duplicate a picker.
export const STATUS_MENU: { status: Exclude<FeedbackStatus, "new">; hint?: string }[] = [
  { status: "in_review" },
  { status: "backlog", hint: "tells the tester" },
  { status: "in_development", hint: "tells the tester" },
  { status: "done", hint: "notifies by email" },
  { status: "rejected", hint: "needs a reason" },
  { status: "duplicate", hint: "pick the original" },
];

export const TYPE_LABEL: Record<FeedbackType, string> = {
  bug: "Bug",
  idea: "Idea",
  question: "Question",
  praise: "Praise",
};

// Type colours, also the Insights stack order: Idea, Bug, Praise, Question.
export const TYPE_COLOR: Record<FeedbackType, string> = {
  idea: "#509EE3",
  bug: "#E07A5F",
  praise: "#5B5EA6",
  question: "#84BB4C",
};

export const TYPE_ORDER: FeedbackType[] = ["idea", "bug", "praise", "question"];

export const SOURCE_LABEL: Record<FeedbackSource, string> = {
  form: "Form",
  prompt: "Prompt",
  assistant: "Assistant",
};

export const REJECT_REASONS: { key: RejectReason; label: string; tester: string }[] = [
  { key: "wont_do", label: "Won't do", tester: "We've decided not to build this." },
  { key: "works_as_intended", label: "Works as intended", tester: "This is how it's meant to work." },
  { key: "cannot_reproduce", label: "Can't reproduce", tester: "We couldn't make it happen on our side." },
  { key: "out_of_scope", label: "Out of scope", tester: "This is outside what Ogen sets out to do." },
];

export function rejectReasonLabel(key: string): string {
  return REJECT_REASONS.find((r) => r.key === key)?.label ?? key;
}

// What the tester reads as the status of a done item, by type.
export const DONE_LABEL: Record<FeedbackType, string> = {
  bug: "Fixed",
  idea: "Shipped",
  question: "Answered",
  praise: "Thanks",
};

// The prefilled message of the Done dialog, by type of the first item.
export const DONE_MESSAGE: Record<FeedbackType, string> = {
  bug: "Good news, {first_name}: the bug you reported is fixed. Thanks for flagging it.",
  idea: "Good news, {first_name}: your idea is live. Thanks for suggesting it.",
  question: "Hi {first_name}, we've answered your question. Thanks for asking.",
  praise: "Thanks, {first_name}! It means a lot to the team.",
};

export const REJECT_MESSAGE: Record<RejectReason, string> = {
  wont_do: "Hi {first_name}, thanks for this. We've thought it through and won't be building it for now.",
  works_as_intended:
    "Hi {first_name}, thanks for flagging this. It works as intended, but your note shows us where it reads as confusing.",
  cannot_reproduce:
    "Hi {first_name}, we tried but couldn't reproduce this. If it happens again, send it with the steps and we'll take another look.",
  out_of_scope: "Hi {first_name}, thanks for this. It's outside what Ogen sets out to do, so we won't take it on.",
};

export const SKIP_REASON: Record<string, string> = {
  not_found: "not found",
  skipped_manual_override: "an admin set its status",
};

export const PROMPT_LABEL: Record<string, string> = {
  first_post: "After the first post",
  first_campaign: "After the first campaign",
  day_14: "On day 14",
};

export const IMPACT_LABEL: Record<string, string> = {
  nice_to_have: "Nice to have",
  saves_time: "Saves time",
  blocking: "Blocking",
};

export const ASSISTANT_REASON_LABEL: Record<string, string> = {
  made_up: "Made things up",
  off_brand: "Off brand",
  ignored_request: "Ignored the request",
  too_long: "Too long",
  other: "Other",
};

// firstName is the first word of a name, or of the email's local part.
export function firstName(name: string, email = ""): string {
  const n = name.trim().split(/\s+/)[0];
  if (n) return n;
  return email.split("@")[0] ?? "";
}

// greet fills {first_name} in a prefilled message. Ogen stores a message as
// written, so for several testers at once, who can't share one name, the
// placeholder is dropped with its comma: "Good news, {first_name}: …" reads
// "Good news: …".
export function greet(message: string, name: string): string {
  return name ? message.replaceAll("{first_name}", name) : message.replace(/,? ?\{first_name\}/g, "");
}

// fillTemplate expands the reply variables from an item.
export function fillTemplate(
  body: string,
  vars: { firstName: string; displayId: string; workspace: string },
): string {
  return body
    .replaceAll("{first_name}", vars.firstName || "there")
    .replaceAll("{display_id}", vars.displayId)
    .replaceAll("{workspace}", vars.workspace);
}

// age reads a time as a short distance from now: "now", "5m", "3h", "2d",
// "6w".
export function age(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 14) return `${Math.floor(s / 86400)}d`;
  return `${Math.floor(s / (86400 * 7))}w`;
}

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// duration reads seconds as "45m", "5h" or "2.5d".
export function duration(seconds: number): string {
  if (seconds <= 0) return "—";
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))}m`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h`;
  const d = seconds / 86400;
  return `${d < 10 ? d.toFixed(1).replace(/\.0$/, "") : Math.round(d)}d`;
}

// cleanTag lower-cases a typed tag and dashes everything outside [a-z0-9-],
// at most 32 characters.
export function cleanTag(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .slice(0, 32);
}

// trimDashes drops leading and trailing dashes, which cleanTag leaves while
// you type.
export function trimDashes(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && s[start] === "-") start++;
  while (end > start && s[end - 1] === "-") end--;
  return s.slice(start, end);
}

// byText orders strings alphabetically, for sort().
export const byText = (a: string, b: string) => a.localeCompare(b);

// normalizeDate reads a typed day ("2026-1-5" or "2026-01-05") as
// YYYY-MM-DD, or "" when it isn't a real date.
export function normalizeDate(raw: string): string {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw.trim());
  if (!m) return "";
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return "";
  return date.toISOString().slice(0, 10);
}

export const MAX_TAGS = 10;
export const MAX_MESSAGE = 10_000;
