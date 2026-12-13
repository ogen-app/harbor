"use client";

import { BugIcon, ChatCircleTextIcon, LightbulbIcon, QuestionIcon, HeartIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { STATUS_LABEL, STATUS_TONE, TYPE_COLOR, TYPE_LABEL } from "./labels";
import type { FeedbackStatus, FeedbackType, IssueLink } from "./types";

// Small pieces the inbox, item page and Insights share.

export function StatusPill({ status, className }: { status: FeedbackStatus; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-semibold whitespace-nowrap",
        STATUS_TONE[status],
        className,
      )}
    >
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

const TYPE_ICON: Record<FeedbackType, typeof BugIcon> = {
  bug: BugIcon,
  idea: LightbulbIcon,
  question: QuestionIcon,
  praise: HeartIcon,
};

export function TypeLabel({ type, showLabel = true }: { type: FeedbackType; showLabel?: boolean }) {
  const Icon = TYPE_ICON[type] ?? ChatCircleTextIcon;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-secondary-foreground">
      <Icon className="size-4 shrink-0" weight="duotone" style={{ color: TYPE_COLOR[type] }} aria-hidden />
      {showLabel && <span className="truncate">{TYPE_LABEL[type] ?? type}</span>}
    </span>
  );
}

export function Chip({ children, title, className }: { children: React.ReactNode; title?: string; className?: string }) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex max-w-full shrink-0 items-center truncate rounded-[3px] border border-border bg-secondary px-1.5 py-0.5 text-[11px] leading-4 text-secondary-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}

// IssueChips shows the linked Linear issues as plain key chips.
export function IssueChips({ links }: { links: IssueLink[] }) {
  if (links.length === 0) return null;
  return (
    <span className="flex min-w-0 flex-wrap gap-1">
      {links.map((l) => (
        <a
          key={l.issueId || l.key}
          href={l.url || undefined}
          target="_blank"
          rel="noreferrer"
          title={l.title ? `${l.key} · ${l.title}${l.stateName ? ` · ${l.stateName}` : ""}` : l.key}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center rounded-[3px] border border-border px-1.5 py-0.5 font-mono text-[11px] leading-4 text-secondary-foreground hover:text-foreground"
        >
          {l.key}
        </a>
      ))}
    </span>
  );
}

// Initials is the round assignee mark; an empty, dashed ring when unassigned.
export function Initials({ name, email, className }: { name?: string; email?: string; className?: string }) {
  if (!email) {
    return (
      <span
        aria-label="Unassigned"
        className={cn("inline-block size-6 shrink-0 rounded-full border border-dashed border-quaternary", className)}
      />
    );
  }
  const source = (name || email).trim();
  const parts = source.split(/[\s@.]+/).filter(Boolean);
  const text = (parts.length >= 2 ? parts[0][0] + parts[1][0] : source.slice(0, 2)).toUpperCase();
  return (
    <span
      title={name ? `${name} · ${email}` : email}
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-foreground text-[10px] font-semibold text-primary",
        className,
      )}
    >
      {text}
    </span>
  );
}

// Kbd is a dim keyboard-key hint.
export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-4 min-w-4 items-center justify-center rounded-[3px] border border-border px-1 font-sans text-[10px] font-normal text-tertiary-foreground">
      {children}
    </kbd>
  );
}

export function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <section className={cn("rounded-xl bg-primary", className)}>{children}</section>;
}

export function CardTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
      <h2 className="text-sm font-medium text-foreground">{children}</h2>
      {right}
    </div>
  );
}

// Unavailable is the inline "Ogen is unreachable" state of a card.
export function Unavailable({ error }: { error?: string }) {
  return (
    <p className="p-6 text-sm text-tertiary-foreground">
      Ogen is unreachable{error ? `: ${error}` : ""}. Check that Ogen is running and that Harbor’s{" "}
      <code className="font-mono">OGEN_GRPC_ADDR</code> / <code className="font-mono">OGEN_GRPC_TOKEN</code> are set.
    </p>
  );
}
