"use client";

import { PaperclipIcon, RobotIcon, StarIcon } from "@phosphor-icons/react";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { Chip, Initials, IssueChips, StatusPill, TypeLabel } from "./bits";
import { age } from "./labels";
import { adminName, useAdmins } from "./useLookups";
import type { FeedbackSummary } from "./types";

// Columns: select · FB id · type · feedback · from · status · Linear · who ·
// age. Tracks are minmax(0,…) so the row always fits and text truncates.
export const FEEDBACK_GRID =
  "grid grid-cols-[1.25rem_4.25rem_5.5rem_minmax(0,2.6fr)_minmax(0,1.4fr)_7rem_minmax(0,0.7fr)_2.25rem_2.5rem] items-center gap-3";
// The tenant tab has no selection column.
const GRID_NO_SELECT =
  "grid grid-cols-[4.25rem_5.5rem_minmax(0,2.6fr)_minmax(0,1.4fr)_7rem_minmax(0,0.7fr)_2.25rem_2.5rem] items-center gap-3";

export function HeaderCell({ label, align = "left" }: { label: string; align?: "left" | "right" }) {
  return (
    <span
      className={cn(
        "truncate text-xs font-semibold tracking-wide text-tertiary-foreground uppercase",
        align === "right" && "text-right",
      )}
    >
      {label}
    </span>
  );
}

export function FeedbackHeaderRow({
  selectable,
  allState,
  onToggleAll,
}: {
  selectable: boolean;
  allState?: boolean | "indeterminate";
  onToggleAll?: () => void;
}) {
  return (
    <div className={cn(selectable ? FEEDBACK_GRID : GRID_NO_SELECT, "px-6 py-2.5")}>
      {selectable && (
        <Checkbox checked={allState ?? false} onCheckedChange={() => onToggleAll?.()} aria-label="Select all loaded" />
      )}
      <HeaderCell label="ID" />
      <HeaderCell label="Type" />
      <HeaderCell label="Feedback" />
      <HeaderCell label="From" />
      <HeaderCell label="Status" />
      <HeaderCell label="Linear" />
      <HeaderCell label="Who" />
      <HeaderCell label="Age" align="right" />
    </div>
  );
}

export function FeedbackRows({
  items,
  selectable,
  selected,
  onToggle,
  activeIndex = -1,
  onOpen,
}: {
  items: FeedbackSummary[];
  selectable: boolean;
  selected?: Set<string>;
  onToggle?: (id: string) => void;
  activeIndex?: number;
  onOpen: (item: FeedbackSummary) => void;
}) {
  const admins = useAdmins();
  return (
    <>
      {items.map((it, i) => {
        const isNew = it.status === "new";
        const on = selected?.has(it.id) ?? false;
        const from = it.tester.name || it.tester.email || "Removed user";
        return (
          <div
            key={it.id}
            data-row-index={i}
            role="row"
            tabIndex={-1}
            aria-selected={on}
            onClick={() => onOpen(it)}
            className={cn(
              selectable ? FEEDBACK_GRID : GRID_NO_SELECT,
              "group cursor-pointer px-6 py-3 text-sm transition-colors hover:bg-secondary/40",
              on && "bg-secondary/60",
              i === activeIndex && "inset-ring-2 inset-ring-ring/50",
            )}
          >
            {selectable && (
              <Checkbox
                checked={on}
                onClick={(e) => e.stopPropagation()}
                onCheckedChange={() => onToggle?.(it.id)}
                aria-label={`Select ${it.displayId}`}
              />
            )}
            <span className="truncate font-mono text-xs text-tertiary-foreground">{it.displayId}</span>
            <TypeLabel type={it.type} />
            <span className="flex min-w-0 items-center gap-2">
              <span title={it.title} className={cn("truncate", isNew ? "font-semibold text-foreground" : "text-secondary-foreground")}>
                {it.title || <span className="text-tertiary-foreground">No text</span>}
              </span>
              {it.hasAttachments && <PaperclipIcon className="size-3.5 shrink-0 text-tertiary-foreground" aria-label="Has attachments" />}
              {it.source === "assistant" && <RobotIcon className="size-3.5 shrink-0 text-tertiary-foreground" aria-label="From the Assistant" />}
              {it.rating > 0 && (
                <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-tertiary-foreground" aria-label={`Rated ${it.rating} of 5`}>
                  <StarIcon className="size-3" weight="fill" />
                  {it.rating}
                </span>
              )}
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="flex min-w-0 items-center gap-1.5">
                <span title={it.tester.email} className={cn("truncate", it.tester.removed && "text-tertiary-foreground line-through")}>
                  {from}
                </span>
                {it.workspace.groups.slice(0, 2).map((g) => (
                  <Chip key={g.id}>{g.name}</Chip>
                ))}
              </span>
              <span title={it.workspace.name} className="truncate text-xs text-tertiary-foreground">
                {it.workspace.name}
              </span>
            </span>
            <span>
              <StatusPill status={it.status} />
            </span>
            <IssueChips links={it.issueLinks} />
            <Initials email={it.assigneeEmail} name={it.assigneeEmail ? adminName(admins, it.assigneeEmail) : undefined} />
            <span title={new Date(it.createdAt).toLocaleString()} className="text-right text-xs tabular-nums text-tertiary-foreground">
              {age(it.createdAt)}
            </span>
          </div>
        );
      })}
    </>
  );
}

export function SkeletonRows({ selectable = true }: { selectable?: boolean }) {
  return (
    <div className="divide-y divide-border">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className={cn(selectable ? FEEDBACK_GRID : GRID_NO_SELECT, "px-6 py-3.5")}>
          {selectable && <div className="size-4 animate-pulse rounded-[3px] bg-secondary" />}
          <div className="h-3 w-12 animate-pulse rounded bg-secondary" />
          <div className="h-3 w-14 animate-pulse rounded bg-secondary" />
          <div className="h-3 w-56 animate-pulse rounded bg-secondary" />
          <div className="h-3 w-28 animate-pulse rounded bg-secondary" />
          <div className="h-4 w-16 animate-pulse rounded-full bg-secondary" />
          <div className="h-3 w-10 animate-pulse rounded bg-secondary" />
          <div className="size-6 animate-pulse rounded-full bg-secondary" />
          <div className="h-3 w-6 animate-pulse justify-self-end rounded bg-secondary" />
        </div>
      ))}
    </div>
  );
}
