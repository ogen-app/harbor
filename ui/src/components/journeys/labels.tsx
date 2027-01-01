"use client";

import { ArchiveIcon, CircleDashedIcon, PauseCircleIcon, PlayCircleIcon } from "@phosphor-icons/react";
import { billingStatusLabel } from "@/components/billing/format";
import { cn } from "@/lib/utils";
import type { EmailTemplate, JourneyRule, JourneyStatus, JourneyStep, JourneyWait, JourneyWindow, PersonState } from "./types";

// Words and glyphs the Journeys screens share, in ogen's vocabulary
// (journeys.proto).

export const STATUS_LABEL: Record<JourneyStatus, string> = {
  draft: "Draft",
  live: "Live",
  paused: "Paused",
  archived: "Archived",
};

const STATUS_STYLE: Record<JourneyStatus, { tone: string; Icon: typeof PlayCircleIcon }> = {
  draft: { tone: "bg-neutral-400/20 text-secondary-foreground", Icon: CircleDashedIcon },
  live: { tone: "bg-emerald-500/15 text-emerald-800", Icon: PlayCircleIcon },
  paused: { tone: "bg-amber-500/15 text-amber-800", Icon: PauseCircleIcon },
  archived: { tone: "bg-neutral-400/20 text-tertiary-foreground", Icon: ArchiveIcon },
};

// StatusPill is a journey's state as a glyph plus a word.
export function StatusPill({ status }: { status: JourneyStatus }) {
  const s = STATUS_STYLE[status] ?? STATUS_STYLE.draft;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full py-0.5 pr-2 pl-1.5 text-[11px] leading-4 font-semibold whitespace-nowrap", s.tone)}>
      <s.Icon className="size-3" weight="bold" aria-hidden />
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

// TRIGGERS are what enrols people. workspace_created is the only one in v1.
export const TRIGGERS: Record<string, { label: string; sentence: string }> = {
  workspace_created: {
    label: "Someone creates a workspace",
    sentence: "someone creates a workspace. They’re its owner, and they enter the journey straight away.",
  },
};

export function triggerLabel(trigger: string): string {
  return TRIGGERS[trigger]?.label ?? trigger;
}

// EXIT_RULES are fixed in ogen: checked when a step comes due, they end the
// journey for that person.
export function exitSentence(topicNames: string[]): string {
  const clauses = [
    ...(topicNames.length ? [`they turn ${topicNames.join(" or ")} off`] : []),
    "the workspace is suspended or deleted",
    "their address bounces or complains",
  ];
  return `if ${clauses.slice(0, -1).join(", ")}, or ${clauses.at(-1)}.`;
}

// RULES are the skip rules ogen knows, in its menu order. Only
// billing_status_in takes params.
export const RULES: { rule: string; label: string; sentence: (params: string[]) => string }[] = [
  { rule: "has_connected_account", label: "Workspace has a connected account", sentence: () => "an account is already connected" },
  { rule: "has_campaign", label: "Workspace has a campaign", sentence: () => "a campaign already exists" },
  { rule: "has_published_post", label: "Workspace has a published post", sentence: () => "a post is already published" },
  {
    rule: "billing_status_in",
    label: "Workspace’s billing status is…",
    sentence: (p) => (p.length ? `billing is ${p.map((s) => billingStatusLabel(s).toLowerCase()).join(" or ")}` : "billing is (pick a status)"),
  },
];

export function ruleSentence(r: JourneyRule): string {
  const def = RULES.find((d) => d.rule === r.rule);
  return `Skipped when ${def ? def.sentence(r.params) : r.rule}`;
}

// JOURNEY_VARS are the template variables a journey step can fill; ogen
// refuses a template that needs any other.
export const JOURNEY_VARS = new Set(["Name", "WorkspaceName", "AppURL", "UnsubscribeURL"]);

// templateProblem says why a template can't be a step, or null.
export function templateProblem(t: EmailTemplate): string | null {
  const missing = Object.keys(t.variables ?? {})
    .filter((v) => !JOURNEY_VARS.has(v))
    .sort((a, b) => a.localeCompare(b));
  return missing.length ? `needs ${missing.join(", ")}, which a journey step can’t fill` : null;
}

export function fmtWait(w: JourneyWait): string {
  if (!w.days && !w.hours) return "Straight away";
  const parts = [w.days ? `${w.days} ${w.days === 1 ? "day" : "days"}` : "", w.hours ? `${w.hours} ${w.hours === 1 ? "hour" : "hours"}` : ""].filter(Boolean);
  return `Wait ${parts.join(" ")}`;
}

export function fmtWindow(w: JourneyWindow | null): string {
  return w ? `sent between ${w.from} and ${w.to} UTC` : "";
}

// CLOCK is ogen's "HH:MM" rule for a send window.
export const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

export const STATE_LABEL: Record<PersonState, string> = {
  waiting: "Waiting",
  sent: "Sent",
  skipped: "Skipped",
  left: "Left",
  failed: "Failed",
};

export const STATE_HINT: Record<PersonState, string> = {
  waiting: "Their next step is scheduled.",
  sent: "Their latest step was sent.",
  skipped: "Their latest step was skipped, by a rule or a gate at send time.",
  left: "Left the journey on an exit rule, or it was archived.",
  failed: "Their latest step failed to send.",
};

const STATE_TONE: Record<PersonState, string> = {
  waiting: "bg-sky-500/15 text-sky-800",
  sent: "bg-emerald-500/15 text-emerald-800",
  skipped: "bg-neutral-400/20 text-secondary-foreground",
  left: "bg-amber-500/15 text-amber-800",
  failed: "bg-red-500/12 text-red-800",
};

export function StatePill({ state }: { state: PersonState }) {
  return (
    <span
      title={STATE_HINT[state]}
      className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] leading-4 font-semibold whitespace-nowrap", STATE_TONE[state])}
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {STATE_LABEL[state] ?? state}
    </span>
  );
}

// stepTitle is what a step is called: its template's subject, else its key.
export function stepTitle(step: Pick<JourneyStep, "templateKey">, templates: Map<string, EmailTemplate>): string {
  return templates.get(step.templateKey)?.subject || step.templateKey || "Pick an email";
}

export function fmtPct(n: number, of: number): string {
  return of > 0 ? `${Math.round((n / of) * 100)}%` : "—";
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `Today, ${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow, ${time}`;
  const sameYear = d.getFullYear() === now.getFullYear();
  return `${d.toLocaleDateString("en-GB", sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" })}, ${time}`;
}
