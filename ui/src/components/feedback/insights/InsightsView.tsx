"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeftIcon, CaretDownIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Loader } from "@/components/ui/loader";
import { Segmented } from "@/components/ui/segmented";
import { useAudienceCatalog } from "@/components/announcements/AudiencePicker";
import { errorMessage, getInsights } from "../api";
import { Card, CardTitle, Unavailable } from "../bits";
import { SOURCE_LABEL, TYPE_COLOR, TYPE_LABEL, TYPE_ORDER, duration, rejectReasonLabel } from "../labels";
import { WeeklyChart, weeklyTotal } from "./WeeklyChart";
import type { Count, FeedbackSource, Insights } from "../types";

type Period = "7" | "30" | "90";

const PERIODS: { key: Period; label: string }[] = [
  { key: "7", label: "7 days" },
  { key: "30", label: "30 days" },
  { key: "90", label: "90 days" },
];

// inboxLink builds links to the inbox with a filter plus the groups picked
// here and, for numbers about the period, its start day.
function inboxLink(groups: string[], since: string) {
  return (params: Record<string, string>, opts: { period?: boolean } = {}): string => {
    const qs = new URLSearchParams(params);
    for (const g of groups) qs.append("group", g);
    if (opts.period) qs.set("from", since);
    return `/feedback${qs.toString() ? `?${qs}` : ""}`;
  };
}

function Cell({
  label,
  value,
  sub,
  href,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  href?: string;
}) {
  const body = (
    <>
      <p className="text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">{label}</p>
      <p className="mt-1 font-display text-2xl font-medium tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-tertiary-foreground">{sub}</p>}
    </>
  );
  return (
    <div className="min-w-0 px-5 py-4">
      {href ? (
        <Link href={href} className="block hover:opacity-80">
          {body}
        </Link>
      ) : (
        body
      )}
    </div>
  );
}

// Bars is one column of flat horizontal bars, each linking to the inbox.
function Bars({
  title,
  rows,
  label,
  href,
  grey,
}: {
  title: string;
  rows: Count[];
  label?: (k: string) => string;
  href: (k: string) => string;
  grey?: boolean;
}) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="min-w-0 px-5 py-4">
      <h3 className="mb-3 text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-tertiary-foreground">Nothing yet.</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.key}>
              <Link href={href(r.key)} className="group block">
                <span className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate group-hover:underline">{label ? label(r.key) : r.key}</span>
                  <span className="shrink-0 tabular-nums text-secondary-foreground">{r.count}</span>
                </span>
                <span className="mt-1 block h-1.5 bg-secondary">
                  <span
                    className="block h-full"
                    style={{ width: `${(r.count / max) * 100}%`, background: grey ? "#B7B1A9" : "#1C1C1C" }}
                  />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function change(now: number, before: number): string {
  if (before === 0) return now === 0 ? "same as before" : "none the period before";
  const pct = Math.round(((now - before) / before) * 100);
  return pct === 0 ? "same as the period before" : `${pct > 0 ? "+" : ""}${pct}% on the period before`;
}

// InsightsView is the inbox in numbers for a period: an overview, the weekly
// chart by type, and who asks for the most.
export function InsightsView() {
  const { groups } = useAudienceCatalog();
  const [period, setPeriod] = useState<Period>("30");
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [data, setData] = useState<{ insights: Insights | null; available: boolean; error?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updated, setUpdated] = useState<Date | null>(null);
  // The first day of the period the numbers on screen cover, for links.
  const [since, setSince] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const from = new Date(Date.now() - Number(period) * 86_400_000).toISOString();
    getInsights({ from, groups: groupIds }, controller.signal)
      .then((r) => {
        setData(r);
        setSince(from.slice(0, 10));
        setError(null);
        setUpdated(new Date());
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(e, "Couldn’t load Insights."));
      });
    return () => controller.abort();
  }, [period, groupIds]);

  const ins = data?.insights ?? null;
  const groupTotal = useMemo(() => (ins ? ins.byGroup.reduce((s, g) => s + g.count, 0) : 0), [ins]);
  const topGroup = ins?.byGroup.filter((g) => g.key !== "other").sort((a, b) => b.count - a.count)[0];
  const groupName = (id: string) => groups.find((g) => g.id === id)?.name ?? id;
  const inbox = inboxLink(groupIds, since);

  return (
    <main className="flex flex-1 flex-col overflow-auto">
      <header className="flex h-20 shrink-0 items-center gap-4 border-b border-border px-6">
        <Button asChild variant="ghost" size="smIcon" aria-label="Back to the inbox">
          <Link href="/feedback">
            <ArrowLeftIcon className="size-4" />
          </Link>
        </Button>
        <h1 className="flex-1 font-display text-2xl font-medium">Feedback insights</h1>
        <Segmented label="Period" options={PERIODS} value={period} onChange={setPeriod} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="gap-1.5">
              {groupIds.length === 0 ? "All groups" : groupIds.length === 1 ? groupName(groupIds[0]) : `${groupIds.length} groups`}
              <CaretDownIcon className="size-3 text-tertiary-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52">
            {groups.map((g) => (
              <DropdownMenuCheckboxItem
                key={g.id}
                checked={groupIds.includes(g.id)}
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(on) =>
                  setGroupIds((ids) => (on ? [...ids, g.id] : ids.filter((id) => id !== g.id)))
                }
              >
                {g.name}
              </DropdownMenuCheckboxItem>
            ))}
            {groups.length === 0 && <p className="px-3 py-2 text-sm text-tertiary-foreground">No groups.</p>}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <div className="space-y-6 p-6">
        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : !data ? (
          <div className="flex items-center gap-2 text-sm text-tertiary-foreground">
            <Loader className="size-4" />
            Loading…
          </div>
        ) : !data.available || !ins ? (
          <Card>
            <Unavailable error={data.error} />
          </Card>
        ) : (
          <>
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
                <div>
                  <h2 className="text-sm font-medium">Feedback</h2>
                  <p className="text-xs text-tertiary-foreground">
                    <Link href={inbox({ tab: "all" })} className="hover:underline">
                      {ins.open} open
                    </Link>{" "}
                    ·{" "}
                    <Link href={inbox({})} className="hover:underline">
                      {ins.new} new
                    </Link>{" "}
                    · {ins.received} received in the last {period} days
                  </p>
                </div>
                <div className="flex items-center gap-3 text-xs text-tertiary-foreground">
                  {updated && <span>Updated {updated.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>}
                  <Link href="/feedback" className="font-medium text-foreground hover:underline">
                    Open inbox →
                  </Link>
                </div>
              </div>
              <div className="grid grid-cols-2 divide-border border-b border-border sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
                <Cell label={`Last ${period} days`} value={ins.received} sub={change(ins.received, ins.receivedPrevious)} href={inbox({ tab: "all" }, { period: true })} />
                <Cell
                  label="First reply"
                  value={duration(ins.medianFirstReplySeconds)}
                  sub="median, items received in the period"
                />
                <Cell
                  label="Rating"
                  value={ins.ratingCount ? ins.avgRating.toFixed(1) : "—"}
                  sub={`${ins.ratingCount} rated`}
                  href={inbox({ tab: "all", ratingMin: "1" }, { period: true })}
                />
                <Cell
                  label={topGroup ? `From ${topGroup.key}` : "From a group"}
                  value={topGroup && groupTotal ? `${Math.round((topGroup.count / groupTotal) * 100)}%` : "—"}
                  sub={topGroup ? `${topGroup.count} of ${groupTotal}` : "no group sent any"}
                />
                <Cell
                  label="Closed"
                  value={ins.closed}
                  sub={ins.closed ? `${Math.round((ins.closedWithReply / ins.closed) * 100)}% with a reply` : "none in the period"}
                  href={inbox({ tab: "done" })}
                />
              </div>
              <div className="grid divide-border md:grid-cols-3 md:divide-x">
                <Bars
                  title="Where it came from"
                  rows={ins.bySource}
                  label={(k) => SOURCE_LABEL[k as FeedbackSource] ?? k}
                  href={(k) => inbox({ tab: "all", source: k }, { period: true })}
                />
                <Bars title="Top tags (open items)" rows={ins.topTags} href={(k) => inbox({ tab: "all", tag: k })} />
                <Bars
                  title="Rejected by reason"
                  rows={ins.rejectReasons}
                  label={rejectReasonLabel}
                  href={() => inbox({ tab: "rejected" })}
                  grey
                />
              </div>
            </Card>

            <Card>
              <CardTitle>Feedback per week</CardTitle>
              <div className="space-y-4 px-5 py-4">
                <WeeklyChart weeks={ins.weekly} />
                <div className="grid grid-cols-3 divide-x divide-border border-t border-border">
                  <Cell label="Last 8 weeks" value={weeklyTotal(ins.weekly, 8)} />
                  <Cell label={`Last ${period} days`} value={ins.received} />
                  <Cell label={`The ${period} days before`} value={ins.receivedPrevious} sub={change(ins.received, ins.receivedPrevious)} />
                </div>
              </div>
            </Card>

            <Card>
              <CardTitle>Asked for most</CardTitle>
              <div className="grid divide-border lg:grid-cols-2 lg:divide-x">
                {ins.topIssues.length > 0 && (
                  <div className="px-5 py-4">
                    <h3 className="mb-3 text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">Linear issues</h3>
                    <ul className="divide-y divide-border">
                      {ins.topIssues.map((i) => (
                        <li key={i.key} className="flex items-center gap-3 py-2 text-sm">
                          <Link href={inbox({ tab: "all", issueKey: i.key })} className="shrink-0 font-mono text-xs hover:underline">
                            {i.key}
                          </Link>
                          <span className="min-w-0 flex-1 truncate">{i.title}</span>
                          <span className="shrink-0 text-xs text-tertiary-foreground tabular-nums">
                            {i.testers} testers · {i.openItems} open
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="px-5 py-4">
                  <h3 className="mb-3 text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">Most active workspaces</h3>
                  {ins.topWorkspaces.length === 0 ? (
                    <p className="text-sm text-tertiary-foreground">Nothing yet.</p>
                  ) : (
                    <ul className="space-y-2.5">
                      {ins.topWorkspaces.map((w) => {
                        const max = ins.topWorkspaces[0]?.count || 1;
                        return (
                          <li key={w.tenantId}>
                            <Link href={inbox({ tab: "all", tenant: w.tenantId }, { period: true })} className="group block">
                              <span className="flex items-baseline justify-between gap-2 text-sm">
                                <span title={w.name} className="truncate group-hover:underline">
                                  {w.name}
                                </span>
                                <span className="shrink-0 text-xs text-tertiary-foreground tabular-nums">
                                  {w.count}
                                  {w.avgRating > 0 && ` · ★ ${w.avgRating.toFixed(1)}`}
                                </span>
                              </span>
                              <span className="mt-1 flex h-1.5 bg-secondary" style={{ width: `${(w.count / max) * 100}%` }}>
                                {TYPE_ORDER.map((t) =>
                                  w.byType[t] ? (
                                    <span
                                      key={t}
                                      title={`${TYPE_LABEL[t]}: ${w.byType[t]}`}
                                      className="block h-full"
                                      style={{ width: `${(w.byType[t] / w.count) * 100}%`, background: TYPE_COLOR[t] }}
                                    />
                                  ) : null,
                                )}
                              </span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            </Card>
          </>
        )}
      </div>
    </main>
  );
}
