"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DownloadSimpleIcon } from "@phosphor-icons/react";
import { downloadCSV, fmtCount } from "@/components/audience/labels";
import { errorMessage } from "@/components/audience/api";
import { useElementWidth } from "@/components/charts/hooks";
import { Card, CardTitle } from "@/components/feedback/bits";
import { StatusBadge } from "@/components/tenants/EmailsCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { createBroadcast, getBroadcast, getReport, listRecipients, stopBroadcast } from "./api";
import { audienceName, fmtDateTime, fmtPct, StatusPill, topicName, type MarketingCatalog } from "./labels";
import { Preview } from "./Preview";
import { SentEmailDrawer } from "./SentEmailDrawer";
import type { Broadcast, BroadcastProblems, BroadcastReport, Recipient } from "./types";

type Tab = "report" | "recipients" | "content";

// COMPLAINT_WARN is where Harbor starts warning about spam complaints; Gmail
// and Yahoo hold bulk senders to 0.3%.
const COMPLAINT_WARN = 0.001;
const COMPLAINT_LIMIT = 0.003;
const LIVE_MS = 10_000;

// Report is what a started broadcast did, counted from ogen's email log.
// Test sends aren't in it.
export function Report({
  broadcastId,
  catalog,
  onBack,
  onOpen,
}: {
  broadcastId: string;
  catalog: MarketingCatalog;
  onBack: () => void;
  onOpen: (b: Broadcast) => void;
}) {
  const toast = useToast();
  const [report, setReport] = useState<BroadcastReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("report");
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);

  useEffect(() => {
    const ctl = new AbortController();
    getReport(broadcastId, ctl.signal)
      .then((r) => {
        setReport(r);
        setError(null);
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setError(errorMessage(e, "Couldn’t load the report."));
      });
    return () => ctl.abort();
  }, [broadcastId, tick]);

  // While it sends, the numbers move.
  const sending = report?.broadcast.status === "sending";
  useEffect(() => {
    if (!sending) return;
    const t = setInterval(() => setTick((n) => n + 1), LIVE_MS);
    return () => clearInterval(t);
  }, [sending]);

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
  if (!report) return <main className="flex-1" />;
  const b = report.broadcast;

  const duplicate = async () => {
    setBusy(true);
    try {
      const full = await getBroadcast(b.id);
      const copy = await createBroadcast({
        name: `${b.name} (copy)`,
        label: b.label,
        subject: b.subject,
        previewText: b.previewText,
        fromName: b.fromName,
        replyTo: b.replyTo,
        topic: b.topic,
        audienceId: b.audienceId,
        content: full.content ?? [],
      });
      onOpen(copy);
    } catch (e) {
      toast(errorMessage(e, "Couldn’t duplicate it."), { tone: "error" });
      setBusy(false);
    }
  };

  // stop skips the emails not sent yet; people who already got it keep it.
  const stop = async () => {
    setBusy(true);
    try {
      await stopBroadcast(b.id);
      toast("Stopped. The emails not sent yet are skipped.");
      setConfirmStop(false);
      setTick((n) => n + 1);
    } catch (e) {
      toast(errorMessage(e, "Couldn’t stop it."), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const exportCSV = async () => {
    setBusy(true);
    try {
      const rows: Recipient[] = [];
      let token = "";
      do {
        const page = await listRecipients(b.id, { pageToken: token || undefined, pageSize: 200 });
        // An empty page from an outage would end the export early: refuse
        // to download a file that's silently short.
        if (!page.available) throw new Error(page.error || "Ogen’s marketing service is unreachable");
        rows.push(...page.items);
        token = page.nextPageToken;
      } while (token);
      downloadCSV(`${slug(b.name)}-recipients.csv`, [
        ["Email", "Name", "Status", "Opens", "Clicks", "Sent"],
        ...rows.map((r) => [r.toEmail, r.contactName, r.status, String(r.opensCount), String(r.clicksCount), r.createdAt]),
      ]);
    } catch (e) {
      toast(errorMessage(e, "Couldn’t export the recipients."), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const minutes = b.startedAt && b.finishedAt ? Math.max(1, Math.round((new Date(b.finishedAt).getTime() - new Date(b.startedAt).getTime()) / 60000)) : null;

  return (
    <main className="flex flex-1 flex-col overflow-auto">
      <header className="flex h-20 shrink-0 items-center justify-between gap-4 border-b border-border px-6">
        <div className="flex min-w-0 flex-col">
          <span className="flex items-center gap-1 text-xs text-tertiary-foreground">
            Marketing ·
            <button type="button" className="cursor-pointer hover:text-foreground hover:underline" onClick={onBack}>
              Broadcasts
            </button>
          </span>
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="truncate font-display text-2xl leading-tight font-medium">{b.name}</h1>
            <StatusPill status={b.status} />
          </div>
        </div>
        <div className="flex items-center gap-2">
          {b.status === "sending" &&
            (confirmStop ? (
              <>
                <Button variant="ghost" size="sm" onClick={() => setConfirmStop(false)}>
                  Keep sending
                </Button>
                <Button variant="destructiveInverted" size="sm" disabled={busy} onClick={() => void stop()}>
                  Stop the rest now?
                </Button>
              </>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setConfirmStop(true)}>
                Stop
              </Button>
            ))}
          <Button variant="outline" size="sm" onClick={() => setTab("content")}>
            View email
          </Button>
          <Button variant="outline" size="sm" onClick={() => void exportCSV()} disabled={busy}>
            <DownloadSimpleIcon className="size-3.5" />
            Export CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => void duplicate()} disabled={busy}>
            Duplicate as new
          </Button>
        </div>
      </header>

      <div className="space-y-6 p-6">
        <p className="text-[13px] text-secondary-foreground">
          {b.status === "sending" ? "Sending since" : "Sent"} {fmtDateTime(b.startedAt)} to {audienceName(catalog, b.audienceId)} as {topicName(catalog, b.topic)}
          {minutes !== null && ` · finished in ${minutes} min`}
          {b.status === "stopped" && " · stopped before the end"}
        </p>

        <div role="tablist" className="flex gap-6 border-b border-border">
          {(
            [
              ["report", "Report", null],
              ["recipients", "Recipients", report.funnel.sent],
              ["content", "Content", null],
            ] as const
          ).map(([key, label, n]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={cn(
                "-mb-px flex cursor-pointer items-center gap-2 border-b-2 py-3 text-sm outline-none",
                tab === key ? "border-foreground font-semibold text-foreground" : "border-transparent font-medium text-tertiary-foreground hover:text-foreground",
              )}
            >
              {label}
              {n !== null && <span className="text-[11px] text-tertiary-foreground tabular-nums">{fmtCount(n)}</span>}
            </button>
          ))}
        </div>

        {tab === "report" ? (
          <ReportBody report={report} catalog={catalog} />
        ) : tab === "recipients" ? (
          <Recipients broadcast={b} />
        ) : (
          <div className="-mx-6 bg-secondary">
            <Preview input={{ id: b.id }} audienceId={b.audienceId} />
          </div>
        )}
      </div>
    </main>
  );
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "broadcast";
}

function ReportBody({ report, catalog }: { report: BroadcastReport; catalog: MarketingCatalog }) {
  const f = report.funnel;
  const p = report.problems;
  const ns = report.notSent;
  const notSent = ns.topicOff + ns.suppressed + ns.unconfirmed + ns.stopped + ns.failed;
  return (
    <>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-border md:grid-cols-4 xl:grid-cols-[repeat(4,1fr)_1.3fr]">
        <Stat label="Sent" value={f.sent} share={1} note={fmtDateTime(report.broadcast.startedAt)} />
        <Stat label="Delivered" value={f.delivered} share={f.deliveredRate} note={fmtPct(f.deliveredRate, 1)} />
        <Stat label="Opened" value={f.opened} share={f.openRate} note={`${fmtPct(f.openRate)} · inflated by Apple Mail`} />
        <Stat label="Clicked" value={f.clicked} share={f.clickRate} note={`${fmtPct(f.clickRate)} · the reliable number`} />
        <Problems p={p} className="col-span-2 md:col-span-4 xl:col-span-1" />
      </div>
      {notSent > 0 && (
        <p className="text-[12px] text-tertiary-foreground">
          {fmtCount(notSent)} in the audience didn’t get it:{" "}
          {[
            ns.topicOff && `${fmtCount(ns.topicOff)} had ${topicName(catalog, report.broadcast.topic)} off`,
            ns.suppressed && `${fmtCount(ns.suppressed)} suppressed`,
            ns.unconfirmed && `${fmtCount(ns.unconfirmed)} unconfirmed`,
            ns.stopped && `${fmtCount(ns.stopped)} skipped by the stop`,
            ns.failed && `${fmtCount(ns.failed)} failed`,
          ]
            .filter(Boolean)
            .join(", ")}
          .
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card>
          <CardTitle>Opens in the first 48 hours</CardTitle>
          <OpensChart opens={report.opens} />
          <p className="px-5 pb-4 text-[12px] leading-4 text-tertiary-foreground">
            Opens per 2 hours. Apple Mail opens a copy of every message it receives, so treat opens as a trend and clicks as the result.
          </p>
        </Card>
        <Card>
          <CardTitle>Links</CardTitle>
          {report.links.length === 0 ? (
            <p className="p-5 text-[13px] text-tertiary-foreground">No clicks yet.</p>
          ) : (
            <table className="w-full table-fixed text-[13px]">
              <thead>
                <tr className="text-left text-[11px] font-semibold tracking-wide text-tertiary-foreground uppercase">
                  <th className="px-5 py-2.5 font-semibold">Link</th>
                  <th className="w-16 px-3 py-2.5 text-right font-semibold">Clicks</th>
                  <th className="w-32 py-2.5 pr-5 pl-3 text-right font-semibold">Of delivered</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border border-t border-border">
                {report.links.map((l) => (
                  <tr key={l.url}>
                    <td className="px-5 py-2.5">
                      <span className="block truncate">{l.label || "A link the email no longer has"}</span>
                      <span className="block truncate text-[12px] text-tertiary-foreground">{l.url.replace(/^https?:\/\//, "").split("?")[0]}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{fmtCount(l.clicks)}</td>
                    <td className="py-2.5 pr-5 pl-3">
                      <span className="flex items-center justify-end gap-2 tabular-nums text-secondary-foreground">
                        {fmtPct(l.rate, 1)}
                        <span className="h-1 w-12 bg-quaternary">
                          <span className="block h-full bg-foreground" style={{ width: `${Math.min(100, (l.rate / Math.max(...report.links.map((x) => x.rate))) * 100)}%` }} />
                        </span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card>
          <CardTitle>By tier</CardTitle>
          <table className="w-full text-[13px] tabular-nums">
            <thead>
              <tr className="text-[11px] font-semibold tracking-wide text-tertiary-foreground uppercase">
                <th className="px-5 py-2.5 text-left font-semibold">Tier</th>
                <th className="px-3 py-2.5 text-right font-semibold">Sent</th>
                <th className="px-3 py-2.5 text-right font-semibold">Opened</th>
                <th className="px-3 py-2.5 text-right font-semibold">Clicked</th>
                <th className="py-2.5 pr-5 pl-3 text-right font-semibold">Unsubscribed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border border-t border-border">
              {report.tiers.map((t) => (
                <tr key={t.tierId || "none"}>
                  <td className="px-5 py-2.5">{t.tierName || "No workspace"}</td>
                  <td className="px-3 py-2.5 text-right font-semibold">{fmtCount(t.sent)}</td>
                  <td className="px-3 py-2.5 text-right font-semibold">{t.sent ? fmtPct(t.opened / t.sent) : "—"}</td>
                  <td className="px-3 py-2.5 text-right font-semibold">{t.sent ? fmtPct(t.clicked / t.sent) : "—"}</td>
                  <td className="py-2.5 pr-5 pl-3 text-right">{fmtCount(t.unsubscribed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Comparison report={report} />
      </div>
    </>
  );
}

function Stat({ label, value, share, note }: { label: string; value: number; share: number; note: string }) {
  return (
    <div className="flex flex-col gap-2 bg-primary p-5">
      <span className="text-[11px] font-semibold tracking-wide text-tertiary-foreground uppercase">{label}</span>
      <span className="text-2xl font-semibold tabular-nums">{fmtCount(value)}</span>
      <span className="h-1 bg-quaternary" aria-hidden>
        <span className="block h-full bg-foreground" style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }} />
      </span>
      <span className="text-[12px] text-tertiary-foreground">{note}</span>
    </div>
  );
}

function Problems({ p, className }: { p: BroadcastProblems; className?: string }) {
  const complaintTone = p.complaintRate >= COMPLAINT_LIMIT ? "text-red-700" : p.complaintRate >= COMPLAINT_WARN ? "text-amber-800" : "";
  const row = (label: string, n: number, rate: number, sub?: string, tone = "") => (
    <div className="flex items-baseline gap-3 py-2 text-[13px]">
      <span className="flex flex-1 flex-col">
        {label}
        {sub && <span className="text-[11px] text-tertiary-foreground">{sub}</span>}
      </span>
      <span className={cn("font-semibold tabular-nums", tone)}>{fmtCount(n)}</span>
      <span className={cn("w-12 text-right text-[12px] tabular-nums text-tertiary-foreground", tone)}>{fmtPct(rate, 1)}</span>
    </div>
  );
  return (
    <div className={cn("flex flex-col justify-center divide-y divide-border bg-primary px-5 py-2", className)}>
      {row("Unsubscribed", p.unsubscribed, p.unsubscribeRate)}
      {row("Bounced", p.bounced, p.bounceRate, "now suppressed")}
      {row("Spam complaints", p.complained, p.complaintRate, "Gmail’s limit is 0.3%", complaintTone)}
    </div>
  );
}

// OpensChart is the first 48 hours of opens in two-hour bars, the peak
// labelled.
function OpensChart({ opens }: { opens: BroadcastReport["opens"] }) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const h = 180;
  const pad = { l: 36, r: 4, t: 24, b: 22 };
  const max = Math.max(1, ...opens.map((o) => o.opens));
  const peak = opens.reduce((best, o, i) => (o.opens > opens[best].opens ? i : best), 0);
  const step = opens.length ? Math.max(0, width - pad.l - pad.r) / opens.length : 0;
  const x = (i: number) => pad.l + i * step;
  const y = (v: number) => pad.t + (h - pad.t - pad.b) * (1 - v / max);
  const fmtHour = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return (
    <div className="px-5 pt-4">
      <div ref={ref}>
        {width > 0 && opens.length > 0 && (
          <svg width={width} height={h} role="img" aria-label="Opens per two hours over the first 48 hours">
            {[0, max / 2, max].map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#C9C4BD" : "#E6E3DE"} strokeDasharray={t === 0 ? undefined : "4 4"} />
                <text x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end" fill="#6F6A63" className="text-[11px] tabular-nums">
                  {Math.round(t)}
                </text>
              </g>
            ))}
            {opens.map((o, i) => (
              <rect key={o.start} x={x(i) + 1} y={y(o.opens)} width={Math.max(1, step - 2)} height={Math.max(0, y(0) - y(o.opens))} fill={i === peak ? "#2f6f63" : "#9ec9c0"}>
                <title>{`${fmtHour(o.start)}: ${o.opens} opens`}</title>
              </rect>
            ))}
            {opens[peak].opens > 0 && (
              <text x={Math.min(x(peak), width - 190)} y={pad.t - 8} fill="#151515" className="text-[12px]">
                <tspan fontWeight={600}>Peak</tspan> {fmtHour(opens[peak].start)} · {opens[peak].opens} opens
              </text>
            )}
            {[0, 6, 12, 18, 23].map((i) =>
              opens[i] ? (
                <text key={i} x={x(i)} y={h - 4} fill="#6F6A63" className="text-[11px] tabular-nums">
                  {i === 0 ? fmtDateTime(opens[0].start) : `+${i * 2} h`}
                </text>
              ) : null,
            )}
          </svg>
        )}
      </div>
    </div>
  );
}

// Comparison is this broadcast against the previous one sent as the topic.
// For unsubscribes and bounces lower is better.
function Comparison({ report }: { report: BroadcastReport }) {
  const prev = report.previous;
  if (!prev) {
    return (
      <Card>
        <CardTitle>Against the last one</CardTitle>
        <p className="p-5 text-[13px] text-tertiary-foreground">Nothing was sent as this topic before it.</p>
      </Card>
    );
  }
  const month = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-GB", { month: "long" }) : "Before");
  const rows: { label: string; now: number; before: number; lowerIsBetter?: boolean }[] = [
    { label: "Opened", now: report.funnel.openRate, before: prev.funnel.openRate },
    { label: "Clicked", now: report.funnel.clickRate, before: prev.funnel.clickRate },
    { label: "Unsubscribed", now: report.problems.unsubscribeRate, before: prev.problems.unsubscribeRate, lowerIsBetter: true },
    { label: "Bounced", now: report.problems.bounceRate, before: prev.problems.bounceRate, lowerIsBetter: true },
  ];
  return (
    <Card>
      <CardTitle right={<span className="text-[12px] text-tertiary-foreground">Same topic, sent {fmtDateTime(prev.startedAt)}</span>}>
        Against {prev.name}
      </CardTitle>
      <table className="w-full text-[13px] tabular-nums">
        <thead>
          <tr className="text-[11px] font-semibold tracking-wide text-tertiary-foreground uppercase">
            <th className="px-5 py-2.5 text-left font-semibold" />
            <th className="px-3 py-2.5 text-right font-semibold">{month(report.broadcast.startedAt)}</th>
            <th className="px-3 py-2.5 text-right font-semibold">{month(prev.startedAt)}</th>
            <th className="py-2.5 pr-5 pl-3 text-right font-semibold">Change</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border border-t border-border">
          {rows.map((r) => {
            const pts = (r.now - r.before) * 100;
            const better = r.lowerIsBetter ? pts < 0 : pts > 0;
            const digits = r.lowerIsBetter ? 1 : 0;
            const same = Math.abs(pts) < (r.lowerIsBetter ? 0.05 : 0.5);
            return (
              <tr key={r.label}>
                <td className="px-5 py-2.5">{r.label}</td>
                <td className="px-3 py-2.5 text-right font-semibold">{fmtPct(r.now, digits)}</td>
                <td className="px-3 py-2.5 text-right text-tertiary-foreground">{fmtPct(r.before, digits)}</td>
                <td className="py-2.5 pr-5 pl-3 text-right">
                  {same ? (
                    <span className="text-tertiary-foreground">same</span>
                  ) : (
                    <span className={better ? "text-emerald-700" : "text-red-700"}>
                      <span className="font-semibold">
                        {pts > 0 ? "+" : "−"}
                        {Math.abs(pts).toFixed(digits)} pts
                      </span>{" "}
                      {better ? "better" : "worse"}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

const RECIPIENT_STATUSES = ["delivered", "opened", "clicked", "bounced", "complained", "failed", "skipped_stopped"];

function Recipients({ broadcast }: { broadcast: Broadcast }) {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<string>("");
  const [items, setItems] = useState<Recipient[]>([]);
  const [next, setNext] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Recipient | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const query = useMemo(() => ({ q: q.trim(), status: status ? [status] : [] }), [q, status]);
  // The query a page belongs to: a Load more that answers after the search
  // changed is dropped instead of mixing into the new results.
  const shown = useRef(query);

  useEffect(() => {
    shown.current = query;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      setLoading(true);
      listRecipients(broadcast.id, query, ctl.signal)
        .then((r) => {
          setItems(r.items);
          setNext(r.nextPageToken);
          setError(r.available ? null : r.error || "Ogen’s marketing service is unreachable");
        })
        .catch((e) => {
          if (!ctl.signal.aborted) setError(errorMessage(e, "Couldn’t load the recipients."));
        })
        .finally(() => {
          if (!ctl.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [broadcast.id, query]);

  const more = async () => {
    setLoadingMore(true);
    try {
      const r = await listRecipients(broadcast.id, { ...query, pageToken: next });
      if (shown.current !== query) return;
      if (!r.available) throw new Error(r.error || "Ogen’s marketing service is unreachable");
      setItems((all) => [...all, ...r.items]);
      setNext(r.nextPageToken);
    } catch (e) {
      if (shown.current === query) toast(errorMessage(e, "Couldn’t load more recipients."), { tone: "error" });
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-3">
        <Input inputSize="sm" className="max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by address" />
        <select
          aria-label="Status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="h-8 border-b border-quaternary bg-input px-3 text-[13px] outline-none focus:border-foreground"
        >
          <option value="">Every status</option>
          {RECIPIENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}
            </option>
          ))}
        </select>
      </div>
      {error ? (
        <p className="p-6 text-sm text-destructive">{error}</p>
      ) : loading && items.length === 0 ? (
        <div className="h-32 animate-pulse bg-secondary/40" />
      ) : items.length === 0 ? (
        <p className="p-6 text-sm text-tertiary-foreground">No recipients match.</p>
      ) : (
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-left text-[11px] font-semibold tracking-wide text-tertiary-foreground uppercase">
              <th className="px-5 py-2.5 font-semibold">Recipient</th>
              <th className="px-3 py-2.5 font-semibold">Status</th>
              <th className="px-3 py-2.5 text-right font-semibold">Opens</th>
              <th className="px-3 py-2.5 text-right font-semibold">Clicks</th>
              <th className="py-2.5 pr-5 pl-3 text-right font-semibold">Sent</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border border-t border-border">
            {items.map((r) => (
              <tr key={r.id} onClick={() => setOpen(r)} className="cursor-pointer hover:bg-secondary/40">
                <td className="px-5 py-2.5">
                  <span className="block font-medium">{r.contactName || r.toEmail}</span>
                  {r.contactName && <span className="block text-[12px] text-tertiary-foreground">{r.toEmail}</span>}
                </td>
                <td className="px-3 py-2.5">
                  <StatusBadge status={r.status} />
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{fmtCount(r.opensCount)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{fmtCount(r.clicksCount)}</td>
                <td className="py-2.5 pr-5 pl-3 text-right text-tertiary-foreground tabular-nums">{fmtDateTime(r.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {next && (
        <div className="border-t border-border px-5 py-3 text-right">
          <Button variant="outline" size="sm" onClick={() => void more()} disabled={loadingMore}>
            {loadingMore ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
      <SentEmailDrawer emailId={open?.id ?? null} title={broadcast.subject} to={open?.toEmail ?? ""} onClose={() => setOpen(null)} />
    </Card>
  );
}

