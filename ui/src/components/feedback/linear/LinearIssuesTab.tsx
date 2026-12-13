"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Card, Unavailable } from "../bits";
import { age } from "../labels";
import type { FeedbackStatus } from "../types";
import * as lin from "./api";
import { dismiss, dismissed, type Decide } from "./LinearCard";
import { StatePill } from "./StatePill";
import type { IssueRow, IssuesResponse, LinearStatus } from "./types";
import { usePolled } from "./usePolled";

const GRID =
  "grid grid-cols-[5.5rem_minmax(0,2.4fr)_minmax(0,1.2fr)_7rem_minmax(0,1fr)_5.5rem_4rem_4rem] items-center gap-3";

const STATES = [
  { key: "", label: "All issues" },
  { key: "not_done", label: "Not done" },
  { key: "done_open", label: "Done, feedback still open" },
];

function inbox(key: string) {
  return `/feedback?tab=all&issueKey=${encodeURIComponent(key)}`;
}

// DecisionRow is the banner a row needing a decision floats up with.
function DecisionRow({ row, decide }: { row: IssueRow; decide: Decide }) {
  const s = row.suggestion!;
  const i = row.issue;
  const done = s.kind === "review_done";
  const key = `${i.issueId}:${s.kind}:tab`;
  const [hidden, setHidden] = useState(() => dismissed(key));
  if (hidden) return null;
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-3 px-6 py-2 text-sm",
        done ? "bg-emerald-500/10" : "bg-red-500/5",
      )}
    >
      <span className="min-w-0 flex-1">
        <b>{i.identifier}</b>{" "}
        {done
          ? `moved to Done ${lin.ago(i.linearUpdatedAt)}. Is it live for testers? ${s.feedbackIds.length} item${s.feedbackIds.length === 1 ? " is" : "s are"} still open.`
          : `was canceled in Linear. ${s.feedbackIds.length} item${s.feedbackIds.length === 1 ? " is" : "s are"} still open.`}
      </span>
      {done ? (
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              dismiss(key);
              setHidden(true);
            }}
          >
            Not yet
          </Button>
          <Button variant="defaultInverted" size="sm" onClick={() => decide(i.identifier, s.feedbackIds, "done")}>
            Review and notify
          </Button>
        </>
      ) : (
        <>
          <Button variant="outline" size="sm" onClick={() => decide(i.identifier, s.feedbackIds, "done")}>
            Mark done…
          </Button>
          <Button variant="outline" size="sm" onClick={() => decide(i.identifier, s.feedbackIds, "rejected" as Exclude<FeedbackStatus, "new">)}>
            Reject…
          </Button>
        </>
      )}
    </div>
  );
}

// LinearIssuesTab is the inbox's Linear issues tab: each linked issue with its
// real state and feedback counts, the ones needing a decision first.
export function LinearIssuesTab({ status, decide, version }: { status: LinearStatus | null; decide: Decide; version: number }) {
  const [project, setProject] = useState("");
  const [state, setState] = useState("not_done");
  const { value, error } = usePolled<IssuesResponse>((signal) => lin.issues({ project, state }, signal), [project, state, version]);
  const rows = useMemo(() => value?.items ?? [], [value]);
  const projects = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) if (r.issue.projectId) m.set(r.issue.projectId, r.issue.projectName);
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows]);

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
        <h2 className="text-sm font-medium">
          Linear issues
          <span className="font-normal text-tertiary-foreground"> · linked from feedback</span>
        </h2>
        <div className="flex items-center gap-3 text-xs">
          {status?.connected && <span className="text-tertiary-foreground">Live · {lin.ago(status.lastWebhookAt ?? status.lastReconcileAt)}</span>}
          <select
            aria-label="Project"
            value={project}
            onChange={(e) => setProject(e.target.value)}
            className="h-8 rounded-none border-b border-quaternary bg-input px-2 text-sm outline-none focus:border-foreground"
          >
            <option value="">All projects</option>
            {projects.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label="State"
            value={state}
            onChange={(e) => setState(e.target.value)}
            className="h-8 rounded-none border-b border-quaternary bg-input px-2 text-sm outline-none focus:border-foreground"
          >
            {STATES.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {status && !status.configured ? (
        <p className="p-6 text-sm text-tertiary-foreground">Linear isn’t connected. Connect it in Feedback settings.</p>
      ) : error && !value ? (
        <p className="p-6 text-sm text-destructive">{error}</p>
      ) : !value ? (
        <p className="p-6 text-sm text-tertiary-foreground">Loading…</p>
      ) : !value.available ? (
        <Unavailable error={value.error} />
      ) : rows.length === 0 ? (
        <p className="p-12 text-center text-sm text-tertiary-foreground">No linked issues here.</p>
      ) : (
        <div role="table" aria-label="Linear issues" className="divide-y divide-border">
          <div className={cn(GRID, "px-6 py-2.5 text-xs font-semibold tracking-wide text-tertiary-foreground uppercase")}>
            <span>Issue</span>
            <span>Title</span>
            <span>Project</span>
            <span>Linear state</span>
            <span>Assignee</span>
            <span className="text-right">Feedback</span>
            <span className="text-right">Testers</span>
            <span className="text-right">Changed</span>
          </div>
          {rows.map((r) => (
            <div key={r.issue.issueId} role="row">
              {r.suggestion && r.suggestion.kind !== "move" && <DecisionRow row={r} decide={decide} />}
              <Link href={inbox(r.issue.identifier)} className={cn(GRID, "px-6 py-3 text-sm hover:bg-secondary/40")}>
                <span className="font-mono text-xs">{r.issue.identifier}</span>
                <span title={r.issue.title} className="truncate">
                  {r.issue.title}
                </span>
                <span className="truncate text-secondary-foreground">{r.issue.projectName || "—"}</span>
                <span>
                  <StatePill type={r.issue.stateType} name={r.issue.stateName} />
                </span>
                <span className="truncate text-secondary-foreground">{r.issue.assigneeName || "—"}</span>
                <span className="text-right tabular-nums">
                  {r.counts.openItems}/{r.counts.items}
                </span>
                <span className="text-right tabular-nums">{r.counts.testers}</span>
                <span className="text-right text-xs text-tertiary-foreground">
                  {age(r.issue.linearUpdatedAt ?? r.issue.syncedAt)}
                </span>
              </Link>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
