"use client";

import { useState } from "react";
import { ArrowSquareOutIcon, LinkBreakIcon, PlusIcon, LinkIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { EMPTY_FILTER, errorMessage, listFeedback, setStatus } from "../api";
import { Card, CardTitle, Kbd } from "../bits";
import { STATUS_LABEL, dateTime } from "../labels";
import type { FeedbackDetail, FeedbackStatus, FeedbackSummary } from "../types";
import * as lin from "./api";
import { StatePill } from "./StatePill";
import type { CardLink, LinearCardData, Suggestion } from "./types";

// summariesFor reads the issue's linked items by id, for the status dialogs.
export async function summariesFor(issueKey: string, ids: string[]): Promise<FeedbackSummary[]> {
  const r = await listFeedback({ ...EMPTY_FILTER, issueKey }, { statuses: [], sort: "received_asc", pageSize: 100 });
  return (r.items ?? []).filter((i) => ids.includes(i.id));
}

export type Decide = (issueKey: string, ids: string[], status: Exclude<FeedbackStatus, "new">) => void;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-tertiary-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-foreground">{children}</dd>
    </div>
  );
}

function historyText(e: CardLink["history"][number]): string {
  const who = e.actorName ? `${e.actorName}: ` : "";
  switch (e.field) {
    case "state":
      return `${who}${e.from || "—"} → ${e.to}`;
    case "assignee":
      return `${who}assigned ${e.to || "nobody"}`;
    case "project":
      return `${who}moved to ${e.to || "no project"}`;
    case "team":
      return `${who}moved to team ${e.to}`;
    case "priority":
      return `${who}priority ${lin.PRIORITY_LABEL[Number(e.to)] ?? e.to}`;
    case "duplicate":
      return `${who}marked a duplicate`;
    case "deleted":
      return `${who}deleted ${e.from}`;
    default:
      return `${who}${e.field}`;
  }
}

function LinkView({
  link,
  feedbackId,
  decide,
  onChanged,
  onLink,
}: {
  link: CardLink;
  feedbackId: string;
  decide: Decide;
  onChanged: () => void;
  onLink: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const i = link.issue;
  const canceled = i.stateType === "canceled" && !i.duplicateOfId;

  const unlink = async () => {
    setBusy(true);
    try {
      await lin.unlink([feedbackId], i.issueId);
      toast(`Unlinked from ${i.identifier}.`);
      onChanged();
    } catch (e) {
      toast(lin.linearError(e, "Couldn’t unlink."), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  // Undo a duplicate move: back to the issue Linear marked a duplicate.
  const undoDuplicate = async (from: string) => {
    setBusy(true);
    try {
      await lin.link([feedbackId], from);
      await lin.unlink([feedbackId], i.issueId);
      toast("Moved back.");
      onChanged();
    } catch (e) {
      toast(lin.linearError(e, "Couldn’t undo."), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 px-5 py-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2">
            <a href={i.url} target="_blank" rel="noreferrer" className="font-mono text-sm font-semibold hover:underline">
              {i.identifier}
            </a>
            <StatePill type={i.stateType} name={i.stateName} />
          </p>
          <p title={i.title} className="mt-0.5 truncate text-sm">
            {i.title}
          </p>
        </div>
        <a href={i.url} target="_blank" rel="noreferrer" aria-label="Open in Linear" className="text-tertiary-foreground hover:text-foreground">
          <ArrowSquareOutIcon className="size-4" />
        </a>
      </div>

      {link.movedFrom.map((d) => (
        <div key={d.issueId} className="rounded-[3px] border border-border bg-secondary px-3 py-2 text-xs">
          Linear marked <b>{d.identifier}</b> a duplicate of {i.identifier}. Harbor moved the items here and tracks {i.identifier} now.{" "}
          <button type="button" className="cursor-pointer font-semibold underline" disabled={busy} onClick={() => void undoDuplicate(d.issueId)}>
            Undo
          </button>
        </div>
      ))}

      {canceled && (
        <div className="space-y-2 rounded-[3px] border border-red-500/30 bg-red-500/5 px-3 py-2 text-xs">
          <p>Canceled in Linear. Decide what happens to the feedback.</p>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" onClick={() => decide(i.identifier, link.suggestion?.feedbackIds ?? [feedbackId], "done")}>
              Mark {link.counts.openItems || 1} done…
            </Button>
            <Button size="sm" variant="outline" onClick={() => decide(i.identifier, link.suggestion?.feedbackIds ?? [feedbackId], "rejected")}>
              Reject…
            </Button>
            <Button size="sm" variant="ghost" onClick={onLink}>
              Link another issue
            </Button>
          </div>
        </div>
      )}

      <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1.5 text-sm">
        <Row label="Project">{i.projectName || "—"}</Row>
        <Row label="Assignee">{i.assigneeName || "Unassigned"}</Row>
        <Row label="Priority">{lin.PRIORITY_LABEL[i.priority] ?? "—"}</Row>
        <Row label="Cycle">{i.cycleName || "—"}</Row>
        <Row label="Feedback">
          {link.counts.openItems} open of {link.counts.items} · {link.counts.testers} tester{link.counts.testers === 1 ? "" : "s"}
        </Row>
      </dl>

      {link.history.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">In Linear</p>
          <ul className="space-y-1 text-xs text-secondary-foreground">
            {link.history.slice(0, 6).map((e) => (
              <li key={e.id} className="flex gap-2">
                <span className="min-w-0 flex-1 truncate">{historyText(e)}</span>
                <span className="shrink-0 text-tertiary-foreground">{dateTime(e.at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!link.tracked && (
        <p className="text-xs text-tertiary-foreground">Harbor isn’t tracking this issue; these are the details Ogen last saw.</p>
      )}
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => void unlink()} disabled={busy}>
          <LinkBreakIcon className="size-3.5" />
          Unlink
        </Button>
      </div>
    </div>
  );
}

// LinearCard is the item page's Linear card: each linked issue with its state,
// fields and history, the decisions it needs, and what to do when Linear's
// connection is lost.
export function LinearCard({
  data,
  error,
  feedbackId,
  decide,
  onChanged,
  onCreate,
  onLink,
  onOpenSettings,
}: {
  data: LinearCardData | null;
  error: string | null;
  feedbackId: string;
  decide: Decide;
  onChanged: () => void;
  onCreate: () => void;
  onLink: () => void;
  onOpenSettings: () => void;
}) {
  const st = data?.status;
  const lost = st && st.configured && (!!st.revokedAt || !!st.disconnectedAt);
  return (
    <Card>
      <CardTitle
        right={
          st?.connected && (
            <span className="text-xs text-tertiary-foreground">Live · {lin.ago(st.lastWebhookAt ?? st.lastReconcileAt)}</span>
          )
        }
      >
        Linear
      </CardTitle>
      {lost && (
        <div className="border-b border-border bg-amber-500/10 px-5 py-2 text-xs">
          Linear access was {st.revokedAt ? "revoked" : "disconnected"} on {dateTime((st.revokedAt || st.disconnectedAt)!)}; states are
          from then.{" "}
          <button type="button" className="cursor-pointer font-semibold underline" onClick={onOpenSettings}>
            Reconnect Linear
          </button>
        </div>
      )}
      {error && !data ? (
        <p className="px-5 py-4 text-sm text-tertiary-foreground">{lin.linearError(new Error(error), error)}</p>
      ) : !data ? (
        <p className="px-5 py-4 text-sm text-tertiary-foreground">Loading…</p>
      ) : data.links.length === 0 ? (
        <div className="space-y-3 px-5 py-4">
          <p className="text-sm text-tertiary-foreground">
            {st?.configured ? "Not linked to a Linear issue." : "Linear isn’t connected."}
          </p>
          {st?.connected && (
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={onCreate}>
                <PlusIcon className="size-3.5" />
                Create issue
                <Kbd>C</Kbd>
              </Button>
              <Button variant="outline" size="sm" onClick={onLink}>
                <LinkIcon className="size-3.5" />
                Link existing
                <Kbd>L</Kbd>
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="divide-y divide-border">
          {data.links.map((l) => (
            <LinkView key={l.issue.issueId} link={l} feedbackId={feedbackId} decide={decide} onChanged={onChanged} onLink={onLink} />
          ))}
        </div>
      )}
    </Card>
  );
}

const DISMISSED = "harbor.feedback.linearDismissed";

export function dismissed(key: string): boolean {
  try {
    return (JSON.parse(window.sessionStorage.getItem(DISMISSED) ?? "[]") as string[]).includes(key);
  } catch {
    return false;
  }
}

export function dismiss(key: string) {
  try {
    const all = JSON.parse(window.sessionStorage.getItem(DISMISSED) ?? "[]") as string[];
    window.sessionStorage.setItem(DISMISSED, JSON.stringify([...all, key]));
  } catch {
    // Blocked storage: it shows again next time.
  }
}

// SuggestionBanner sits above the item page's content: an undo strip after
// Linear moved the item, or the decision one of its issues needs.
export function SuggestionBanner({
  data,
  detail,
  decide,
  onChanged,
  onOpenSettings,
}: {
  data: LinearCardData | null;
  detail: FeedbackDetail;
  decide: Decide;
  onChanged: () => void;
  onOpenSettings: () => void;
}) {
  const toast = useToast();
  const [hidden, setHidden] = useState<string[]>([]);
  // The clock as the page opened: an undo strip shows for a week after the move.
  const [now] = useState(() => Date.now());
  const item = detail.feedback.summary;
  const pending = data?.links
    .map((l) => ({ link: l, s: l.suggestion }))
    .find((x): x is { link: CardLink; s: Suggestion } => !!x.s && x.s.feedbackIds.includes(item.id));

  // The last status change, when Linear made it.
  const lastStatus = [...detail.timeline].reverse().find((e) => e.event?.kind === "status")?.event;
  const autoMove = lastStatus && lastStatus.actor.kind === "linear" ? lastStatus : null;

  if (pending) {
    const key = `${pending.link.issue.issueId}:${pending.s.kind}:${item.id}`;
    if (hidden.includes(key) || dismissed(key)) return null;
    const i = pending.link.issue;
    const tone =
      pending.s.kind === "review_done"
        ? "border-emerald-500/30 bg-emerald-500/10"
        : pending.s.kind === "canceled"
          ? "border-red-500/30 bg-red-500/5"
          : "border-sky-500/30 bg-sky-500/10";
    return (
      <div className={cn("flex flex-wrap items-center gap-3 rounded-[3px] border px-4 py-2 text-sm", tone)}>
        <span className="min-w-0 flex-1">
          {pending.s.kind === "review_done" && (
            <>
              <b>{i.identifier}</b> moved to Done {lin.ago(i.linearUpdatedAt)}. Is it live for testers?{" "}
              {pending.s.feedbackIds.length} item{pending.s.feedbackIds.length === 1 ? " is" : "s are"} still open.
            </>
          )}
          {pending.s.kind === "canceled" && (
            <>
              <b>{i.identifier}</b> was canceled in Linear. Decide what happens to the feedback.
            </>
          )}
          {pending.s.kind === "move" && (
            <>
              <b>{i.identifier}</b> is {i.stateName} in Linear; this item is {STATUS_LABEL[item.status]}.
            </>
          )}
        </span>
        {pending.s.kind === "review_done" && (
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                dismiss(key);
                setHidden((h) => [...h, key]);
              }}
            >
              Not yet
            </Button>
            <Button variant="defaultInverted" size="sm" onClick={() => decide(i.identifier, pending.s.feedbackIds, "done")}>
              Review and notify
            </Button>
          </>
        )}
        {pending.s.kind === "canceled" && (
          <>
            <Button variant="outline" size="sm" onClick={() => decide(i.identifier, pending.s.feedbackIds, "done")}>
              Mark done…
            </Button>
            <Button variant="outline" size="sm" onClick={() => decide(i.identifier, pending.s.feedbackIds, "rejected")}>
              Reject…
            </Button>
          </>
        )}
        {pending.s.kind === "move" && pending.s.target && (
          <Button
            variant="defaultInverted"
            size="sm"
            onClick={() => decide(i.identifier, [item.id], pending.s.target as Exclude<FeedbackStatus, "new">)}
          >
            Move to {STATUS_LABEL[pending.s.target as FeedbackStatus]}
          </Button>
        )}
      </div>
    );
  }

  if (autoMove && autoMove.fromStatus && now - new Date(autoMove.createdAt).getTime() < 7 * 86_400_000) {
    const undo = async () => {
      try {
        await setStatus({ ids: [item.id], status: autoMove.fromStatus as FeedbackStatus, notify: false });
        toast("Moved back. Linear won’t move this item again until you do.");
        onChanged();
      } catch (e) {
        toast(errorMessage(e, "Couldn’t undo."), { tone: "error" });
      }
    };
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-[3px] border border-border bg-secondary px-4 py-2 text-sm">
        <span className="min-w-0 flex-1">
          Linear moved this item from {STATUS_LABEL[autoMove.fromStatus as FeedbackStatus]} to{" "}
          {STATUS_LABEL[autoMove.toStatus as FeedbackStatus]} on {dateTime(autoMove.createdAt)}.
        </span>
        <Button variant="ghost" size="sm" onClick={() => void undo()}>
          Undo
        </Button>
        <Button variant="ghost" size="sm" onClick={onOpenSettings}>
          Linear settings
        </Button>
      </div>
    );
  }
  return null;
}
