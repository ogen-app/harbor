"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckIcon, ExclamationMarkIcon, XIcon } from "@phosphor-icons/react";
import { errorMessage } from "@/components/audience/api";
import { fmtCount, plural } from "@/components/audience/labels";
import { Card, CardTitle } from "@/components/feedback/bits";
import { Button } from "@/components/ui/button";
import { DateTimePicker } from "@/components/ui/date-time-picker";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { cancelBroadcast, getBroadcast, reviewBroadcast, scheduleBroadcast, stopBroadcast } from "./api";
import { typeName } from "./editor/catalog";
import { audienceName, fmtDateTime, fmtTime, ogenMessage, StatusPill, topicName, type MarketingCatalog } from "./labels";
import { lastTest, SendTestButton } from "./SendTest";
import type { Broadcast, BroadcastCheck, BroadcastReview, CheckLevel } from "./types";

const CHECK_LABEL: Record<string, string> = {
  content: "Content",
  audience: "Audience",
  topic: "Topic",
  sender: "Sender",
  size: "Size",
  image_alt: "Images",
  test: "Test",
};
const ORDER = ["audience", "topic", "sender", "content", "size", "test", "image_alt"];
// Checks that point at a block in the email, which the editor can open.
const IN_EDITOR = new Set(["content", "image_alt", "size"]);

const SENDING_POLL_MS = 5000;

// Review is the last check before a broadcast goes out: ogen's checks, then
// send now or schedule. Only an error blocks sending; a warning says how to
// fix it.
export function Review({
  broadcastId,
  catalog,
  onBack,
  onEdit,
  onReport,
}: {
  broadcastId: string;
  catalog: MarketingCatalog;
  onBack: () => void;
  onEdit: (blockId?: string) => void;
  onReport: () => void;
}) {
  const toast = useToast();
  const [b, setB] = useState<Broadcast | null>(null);
  const [review, setReview] = useState<BroadcastReview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    Promise.all([getBroadcast(broadcastId, ctl.signal), reviewBroadcast(broadcastId, ctl.signal)])
      .then(([bc, r]) => {
        setB(bc);
        setReview(r);
        setError(null);
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setError(errorMessage(e, "Couldn’t review the broadcast."));
      });
    return () => ctl.abort();
  }, [broadcastId, version]);

  // While it sends, follow the count.
  useEffect(() => {
    if (b?.status !== "sending") return;
    const t = setInterval(() => {
      getBroadcast(broadcastId)
        .then(setB)
        .catch(() => {});
    }, SENDING_POLL_MS);
    return () => clearInterval(t);
  }, [b?.status, broadcastId]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  if (error) {
    return (
      <main className="flex flex-1 flex-col gap-4 p-6">
        <p className="text-sm text-destructive">{error}</p>
        <Button variant="outline" size="sm" className="self-start" onClick={onBack}>
          Back to broadcasts
        </Button>
      </main>
    );
  }
  if (!b || !review) return <main className="flex-1" />;

  const test = lastTest(b.id);
  const checks: BroadcastCheck[] = [
    ...review.checks,
    test
      ? ({ key: "test", level: "ok", message: `Sent to ${test.to.join(", ")} at ${fmtTime(test.at)}`, blockId: "" } as const)
      : ({ key: "test", level: "warning", message: "No test sent from this browser yet.", blockId: "" } as const),
  ].sort((x, y) => ORDER.indexOf(x.key) - ORDER.indexOf(y.key));
  const blocking = checks.filter((c) => c.level === "error");
  const toLookAt = checks.filter((c) => c.level !== "ok").length;

  return (
    <main className="flex flex-1 flex-col overflow-auto">
      <header className="flex h-20 shrink-0 items-center justify-between gap-4 border-b border-border px-6">
        <div className="flex min-w-0 flex-col">
          <span className="flex items-center gap-1 text-xs text-tertiary-foreground">
            Marketing ·
            <button type="button" className="cursor-pointer hover:text-foreground hover:underline" onClick={onBack}>
              Broadcasts
            </button>
            · Review
          </span>
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="truncate font-display text-2xl leading-tight font-medium">{b.name || "Untitled broadcast"}</h1>
            <StatusPill status={b.status} />
          </div>
        </div>
        <SendTestButton broadcast={b} onSent={reload} />
      </header>

      <div className="grid items-start gap-6 p-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Card>
          <CardTitle
            right={
              toLookAt > 0 ? (
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                    blocking.length ? "bg-red-500/12 text-red-800" : "bg-amber-500/15 text-amber-800",
                  )}
                >
                  <span className={cn("size-1.5 rounded-full", blocking.length ? "bg-red-600" : "bg-amber-600")} />
                  {blocking.length ? `${plural(blocking.length, "check")} ${blocking.length === 1 ? "blocks" : "block"} sending` : `${toLookAt} to look at`}
                </span>
              ) : (
                <span className="text-[11px] font-semibold text-emerald-800">All clear</span>
              )
            }
          >
            Checks
          </CardTitle>
          <ul className="divide-y divide-border px-5">
            {checks.map((c, i) => (
              <CheckRow
                key={`${c.key}-${i}`}
                check={c}
                detail={c.key === "audience" ? reachLine(review, b, catalog) : c.key === "topic" ? "Named in the footer; its unsubscribe link turns only this topic off." : undefined}
                onFix={b.status === "draft" && c.level !== "ok" && IN_EDITOR.has(c.key) ? () => onEdit(c.blockId || undefined) : undefined}
                fixLabel={c.key === "size" ? "Open the editor" : "Fix in editor"}
              />
            ))}
          </ul>
        </Card>

        <When b={b} review={review} blocking={blocking} catalog={catalog} onEdit={() => onEdit()} onReport={onReport} onChanged={(nb) => {
          setB(nb);
          reload();
        }} toast={toast} />
      </div>
    </main>
  );
}

function reachLine(r: BroadcastReview, b: Broadcast, c: MarketingCatalog): string {
  const won = r.reach.total - r.reach.reachable;
  if (!b.audienceId) return "";
  const parts = [
    r.reach.topicOff ? `${fmtCount(r.reach.topicOff)} have ${topicName(c, b.topic)} off` : "",
    r.reach.suppressed ? `${fmtCount(r.reach.suppressed)} are suppressed` : "",
    r.reach.unconfirmed ? `${fmtCount(r.reach.unconfirmed)} haven’t confirmed` : "",
  ].filter(Boolean);
  return `${fmtCount(r.reach.reachable)} of ${fmtCount(r.reach.total)} in ${audienceName(c, b.audienceId)} will get it${won > 0 ? `. ${fmtCount(won)} won’t: ${parts.join(", ")}` : ""}.`;
}

function CheckRow({ check, detail, onFix, fixLabel }: { check: BroadcastCheck; detail?: string; onFix?: () => void; fixLabel: string }) {
  return (
    <li className="grid grid-cols-[1.25rem_5.5rem_1fr_auto] items-start gap-3 py-3.5 text-[13px]">
      <LevelGlyph level={check.level} />
      <span className="font-medium text-secondary-foreground">{CHECK_LABEL[check.key] ?? check.key}</span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-foreground">{ogenMessage(check.message, typeName)}</span>
        {detail && <span className="text-[12px] text-tertiary-foreground">{detail}</span>}
      </span>
      {onFix ? (
        <button type="button" onClick={onFix} className="cursor-pointer text-[13px] font-medium whitespace-nowrap underline-offset-2 hover:underline">
          {fixLabel}
        </button>
      ) : (
        <span />
      )}
    </li>
  );
}

function LevelGlyph({ level }: { level: CheckLevel }) {
  const [Icon, tone, word] =
    level === "error"
      ? [XIcon, "bg-red-500/15 text-red-700", "Error"]
      : level === "warning"
        ? [ExclamationMarkIcon, "bg-amber-500/20 text-amber-800", "Warning"]
        : [CheckIcon, "bg-emerald-500/15 text-emerald-700", "OK"];
  return (
    <span className={cn("mt-px flex size-5 items-center justify-center rounded-full", tone)} title={word}>
      <Icon className="size-3" weight="bold" aria-label={word} />
    </span>
  );
}

// When sends now or schedules, and once scheduled or sending, cancels or
// stops.
function When({
  b,
  review,
  blocking,
  catalog,
  onEdit,
  onReport,
  onChanged,
  toast,
}: {
  b: Broadcast;
  review: BroadcastReview;
  blocking: BroadcastCheck[];
  catalog: MarketingCatalog;
  onEdit: () => void;
  onReport: () => void;
  onChanged: (b: Broadcast) => void;
  toast: ReturnType<typeof useToast>;
}) {
  const [mode, setMode] = useState<"now" | "later">("later");
  const [at, setAt] = useState<Date | null>(() => defaultSendAt());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  // The clock, to tell a moment that has passed; it ticks while the page is open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const act = async (fn: () => Promise<Broadcast>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      const nb = await fn();
      toast(done);
      setConfirming(false);
      onChanged(nb);
    } catch (e) {
      setError(errorMessage(e, "That didn’t work."));
    } finally {
      setBusy(false);
    }
  };

  if (b.status === "scheduled") {
    return (
      <Card>
        <CardTitle>When</CardTitle>
        <div className="flex flex-col gap-4 p-5 text-[13px]">
          <p>
            Scheduled for <strong>{fmtDateTime(b.scheduledAt)}</strong> to {audienceName(catalog, b.audienceId)} as {topicName(catalog, b.topic)}.
          </p>
          <p className="text-tertiary-foreground">Cancel to make it a draft again and edit it. Nothing has been sent.</p>
          {error && <p className="text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void act(() => cancelBroadcast(b.id), "Cancelled. It’s a draft again.")}>
              Cancel schedule
            </Button>
          </div>
        </div>
      </Card>
    );
  }

  if (b.status === "sending" || b.status === "sent" || b.status === "stopped") {
    return (
      <Card>
        <CardTitle>{b.status === "sending" ? "Sending" : b.status === "sent" ? "Sent" : "Stopped"}</CardTitle>
        <div className="flex flex-col gap-4 p-5 text-[13px]">
          <p className="tabular-nums">
            <strong className="text-2xl font-semibold">{fmtCount(b.totals.sent)}</strong> sent
            {b.status === "sending" && ` of about ${fmtCount(review.reach.reachable)}`}
            {b.startedAt && <span className="text-tertiary-foreground"> · started {fmtDateTime(b.startedAt)}</span>}
          </p>
          {b.status === "sending" && <p className="text-tertiary-foreground">Stop skips the emails not sent yet. People who already got it keep it.</p>}
          {error && <p className="text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            {b.status === "sending" &&
              (confirming ? (
                <>
                  <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
                    Keep sending
                  </Button>
                  <Button variant="destructiveInverted" size="sm" disabled={busy} onClick={() => void act(() => stopBroadcast(b.id), "Stopped.")}>
                    Stop the rest now?
                  </Button>
                </>
              ) : (
                <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
                  Stop
                </Button>
              ))}
            <Button variant="defaultInverted" size="sm" onClick={onReport}>
              Open the report
            </Button>
          </div>
        </div>
      </Card>
    );
  }

  const reachable = review.reach.reachable;
  const inPast = mode === "later" && (!at || at.getTime() <= now);
  const disabled = busy || blocking.length > 0 || inPast;
  const schedule = () =>
    act(
      async () => (await scheduleBroadcast(b.id, mode === "now" ? null : at!.toISOString())).broadcast,
      mode === "now" ? `Sending to ${fmtCount(reachable)}.` : `Scheduled for ${fmtDateTime(at!.toISOString())}.`,
    );

  return (
    <Card>
      <CardTitle>When</CardTitle>
      <div className="flex flex-col gap-4 p-5 text-[13px]">
        <fieldset className="flex flex-col gap-2.5">
          <legend className="sr-only">When it sends</legend>
          <Radio checked={mode === "now"} onChange={() => setMode("now")} label="Send now" />
          <Radio checked={mode === "later"} onChange={() => setMode("later")} label="Schedule" />
        </fieldset>
        {mode === "later" && (
          <div className="flex flex-col gap-1.5 pl-7">
            <DateTimePicker value={at} onChange={setAt} aria-label="Send at" />
            <p className="text-[12px] text-tertiary-foreground">
              {tz}. Everyone gets it at that moment; Ogen doesn’t know each person’s time zone yet.
              {inPast && at ? " That moment has passed." : ""}
            </p>
          </div>
        )}
        <p className="bg-secondary px-3 py-2.5 text-[12px] leading-4 text-secondary-foreground">
          The audience is counted again when it sends. Anyone who unsubscribes or bounces before then is left out.
        </p>
        {blocking.length > 0 && <p className="text-[12px] text-destructive">Fix what blocks sending first: {blocking.map((c) => c.message).join(" ")}</p>}
        {error && <p className="text-[12px] text-destructive">{error}</p>}
        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto text-[12px] text-tertiary-foreground">You can cancel until it starts.</span>
          {confirming ? (
            <>
              <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button variant="defaultInverted" size="sm" className="disabled:opacity-40" disabled={disabled} onClick={() => void schedule()}>
                {busy ? "Sending…" : `Send to ${fmtCount(reachable)} now?`}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" size="sm" onClick={onEdit}>
                Back to editing
              </Button>
              <Button
                variant="defaultInverted"
                size="sm"
                className="disabled:opacity-40"
                disabled={disabled}
                onClick={() => (mode === "now" ? setConfirming(true) : void schedule())}
              >
                {mode === "now" ? "Send now" : at && !inPast ? `Schedule for ${fmtDateTime(at.toISOString())}` : "Schedule"}
              </Button>
            </>
          )}
        </div>
      </div>
    </Card>
  );
}

function Radio({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-3">
      <input type="radio" checked={checked} onChange={onChange} className="size-4 accent-[#151515]" />
      {label}
    </label>
  );
}

// defaultSendAt is tomorrow at 10:00, local.
function defaultSendAt(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(10, 0, 0, 0);
  return d;
}
