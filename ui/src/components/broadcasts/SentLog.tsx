"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DownloadSimpleIcon, PaperPlaneTiltIcon } from "@phosphor-icons/react";
import { errorMessage } from "@/components/audience/api";
import { downloadCSV, fmtCount } from "@/components/audience/labels";
import { Card, Kbd, Unavailable } from "@/components/feedback/bits";
import { StatusBadge } from "@/components/tenants/EmailsCard";
import { Button } from "@/components/ui/button";
import { SmartFilterBar, type SmartFilterField, type SmartFilterToken } from "@/components/ui/smart-filter-bar";
import { useToast } from "@/components/ui/toast";
import { useRowKeyboardNav } from "@/lib/useRowKeyboardNav";
import { cn } from "@/lib/utils";
import { listAllBroadcasts, listSent } from "./api";
import { fmtDateTime, topicName, useMarketingCatalog } from "./labels";
import { SentEmailDrawer } from "./SentEmailDrawer";
import type { Broadcast, SentEmail, SentFilter } from "./types";

type FieldKey = "source" | "broadcast" | "topic" | "status" | "recipient" | "sent";
type Token = SmartFilterToken<FieldKey>;

const STATUSES = ["sent", "delivered", "opened", "clicked", "bounced", "complained", "failed", "skipped_stopped"];
const SOURCES: Record<string, string> = { broadcast: "Broadcast" };
const DEFAULT_TOKENS: Token[] = [{ field: "sent", operator: "within the last", value: "30" }];
const GRID = { gridTemplateColumns: "7.5rem minmax(11rem,1.3fr) minmax(14rem,2fr) minmax(8rem,1fr) minmax(8rem,1fr) 8.5rem 4rem 4rem" };
const EXPORT_MAX = 5000;

function humanize(s: string): string {
  const t = s.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// toFilter turns the chips into ListSentEmails' filter. A field ogen filters
// by one value of takes the last chip of it.
function toFilter(tokens: Token[]): SentFilter {
  const f: SentFilter = {};
  const statuses: string[] = [];
  for (const t of tokens) {
    switch (t.field) {
      case "source":
        f.source = t.value;
        break;
      case "broadcast":
        f.broadcast = t.value;
        break;
      case "topic":
        f.topic = t.value;
        break;
      case "status":
        statuses.push(t.value);
        break;
      case "recipient":
        f.recipient = t.value.trim();
        break;
      case "sent": {
        const days = Number(t.value);
        if (Number.isFinite(days) && days > 0) f.from = new Date(Date.now() - days * 86_400_000).toISOString();
        break;
      }
    }
  }
  if (statuses.length) f.status = statuses;
  return f;
}

// SentLog is every marketing email sent, across workspaces and to contacts
// with no workspace. Test sends aren't in it.
export function SentLog() {
  const toast = useToast();
  const catalog = useMarketingCatalog();
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [tokens, setTokens] = useState<Token[]>(DEFAULT_TOKENS);
  const [items, setItems] = useState<SentEmail[]>([]);
  const [next, setNext] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<SentEmail | null>(null);
  const [exporting, setExporting] = useState(false);
  // The filter a page belongs to: a Load more that answers after the filter
  // changed is dropped instead of mixing into the new results.
  const shown = useRef<SentFilter | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    listAllBroadcasts({ status: ["sending", "sent", "stopped"] }, ctl.signal)
      .then((r) => setBroadcasts(r.items))
      .catch(() => {});
    return () => ctl.abort();
  }, []);

  const filter = useMemo(() => toFilter(tokens), [tokens]);

  useEffect(() => {
    const ctl = new AbortController();
    shown.current = filter;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    listSent(filter, undefined, ctl.signal)
      .then((r) => {
        setAvailable(r.available);
        setError(r.available ? null : (r.error ?? null));
        setItems(r.items);
        setNext(r.nextPageToken);
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setError(errorMessage(e, "Couldn’t load the sent log."));
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
    return () => ctl.abort();
  }, [filter]);

  const topicOf = useMemo(() => new Map(broadcasts.map((b) => [b.id, b.topic])), [broadcasts]);

  const fields = useMemo<SmartFilterField<FieldKey>[]>(
    () => [
      { key: "source", label: "Source", type: "enum", operators: ["is"], options: Object.keys(SOURCES), optionLabel: (v) => SOURCES[v] ?? v, displayValue: (v) => SOURCES[v] ?? v },
      {
        key: "broadcast",
        label: "Broadcast",
        type: "enum",
        operators: ["is"],
        options: broadcasts.map((b) => b.id),
        optionLabel: (v) => broadcasts.find((b) => b.id === v)?.name ?? v,
        displayValue: (v) => broadcasts.find((b) => b.id === v)?.name ?? v,
      },
      {
        key: "topic",
        label: "Topic",
        type: "enum",
        operators: ["is"],
        options: catalog.topics.map((t) => t.key),
        optionLabel: (v) => topicName(catalog, v),
        displayValue: (v) => topicName(catalog, v),
      },
      { key: "status", label: "Status", type: "enum", operators: ["is"], options: STATUSES, optionLabel: humanize, displayValue: humanize },
      { key: "recipient", label: "Recipient", type: "text", operators: ["contains"], valuePlaceholder: "address" },
      { key: "sent", label: "Sent", type: "number", operators: ["within the last"], valuePlaceholder: "days", displayValue: (v) => `${v} days` },
    ],
    [broadcasts, catalog],
  );

  const { activeIndex, containerRef } = useRowKeyboardNav({
    count: open ? 0 : items.length,
    onOpen: (i) => setOpen(items[i] ?? null),
  });

  const more = async () => {
    setLoadingMore(true);
    try {
      const r = await listSent(filter, next);
      if (shown.current !== filter) return;
      if (!r.available) throw new Error(r.error || "Ogen’s marketing service is unreachable");
      setItems((all) => [...all, ...r.items]);
      setNext(r.nextPageToken);
    } catch (e) {
      if (shown.current === filter) toast(errorMessage(e, "Couldn’t load more."), { tone: "error" });
    } finally {
      setLoadingMore(false);
    }
  };

  const exportCSV = async () => {
    setExporting(true);
    try {
      const rows = [...items];
      let token = next;
      while (token && rows.length < EXPORT_MAX) {
        const r = await listSent(filter, token);
        // An empty page from an outage would end the export early: refuse
        // to download a file that's silently short.
        if (!r.available) throw new Error(r.error || "Ogen’s marketing service is unreachable");
        rows.push(...r.items);
        token = r.nextPageToken;
      }
      downloadCSV("sent-log.csv", [
        ["Sent", "Recipient", "Name", "Subject", "Source", "Broadcast", "Topic", "Workspace", "Status", "Opens", "Clicks"],
        ...rows.map((e) => [
          e.createdAt,
          e.toEmail,
          e.contactName,
          e.subject,
          e.source,
          e.broadcastName,
          topicOf.get(e.broadcastId) ?? "",
          e.workspaceName,
          e.status,
          String(e.opensCount),
          String(e.clicksCount),
        ]),
      ]);
      if (token) toast(`Exported the first ${fmtCount(rows.length)}. Narrow the filter for the rest.`);
    } catch (e) {
      toast(errorMessage(e, "Couldn’t export."), { tone: "error" });
    } finally {
      setExporting(false);
    }
  };

  return (
    <main className="flex flex-1 flex-col overflow-auto">
      <header className="flex h-20 shrink-0 items-center justify-between border-b border-border px-6">
        <div className="flex flex-col">
          <span className="text-xs text-tertiary-foreground">Marketing</span>
          <h1 className="font-display text-2xl leading-tight font-medium">Sent log</h1>
        </div>
        <Button variant="outline" size="sm" onClick={() => void exportCSV()} disabled={!available || exporting || items.length === 0}>
          <DownloadSimpleIcon className="size-3.5" />
          {exporting ? "Exporting…" : "Export CSV"}
        </Button>
      </header>

      <div className="p-6">
        <Card>
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
            <h2 className="text-sm font-medium">Marketing email sent</h2>
            {!loading && available && (
              <span className="text-[12px] text-tertiary-foreground tabular-nums">
                {fmtCount(items.length)}
                {next ? "+" : ""} shown
              </span>
            )}
          </div>
          <div className="border-b border-border p-3">
            <SmartFilterBar
              fields={fields}
              tokens={tokens}
              onTokensChange={setTokens}
              emptyPlaceholder="Filter by source, broadcast, topic, status, recipient, sent date…"
            />
          </div>

          {loading && items.length === 0 ? (
            <div className="space-y-px p-6">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-10 animate-pulse bg-secondary/60" />
              ))}
            </div>
          ) : !available ? (
            <Unavailable error={error ?? undefined} />
          ) : error ? (
            <p className="p-6 text-sm text-destructive">{error}</p>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-3 p-12 text-center">
              <PaperPlaneTiltIcon className="size-8 text-quaternary" />
              <p className="text-sm text-tertiary-foreground">{tokens.length ? "No marketing email matches." : "No marketing email sent yet."}</p>
            </div>
          ) : (
            <div ref={containerRef} role="table" aria-label="Marketing email sent" className={cn("divide-y divide-border overflow-x-auto", loading && "opacity-60")}>
              <div role="row" style={GRID} className="grid items-center gap-3 px-5 py-2.5">
                {["Sent", "Recipient", "Email", "Topic", "Workspace", "Status", "Opens", "Clicks"].map((h, i) => (
                  <span key={h} className={cn("truncate text-xs font-semibold tracking-wide text-tertiary-foreground uppercase", i >= 6 && "text-right")}>
                    {h}
                  </span>
                ))}
              </div>
              {items.map((e, i) => {
                const engaged = ["delivered", "opened", "clicked", "complained"].includes(e.status) || e.opensCount > 0;
                return (
                  <div
                    key={e.id}
                    role="row"
                    tabIndex={-1}
                    data-row-index={i}
                    onClick={() => setOpen(e)}
                    style={GRID}
                    className={cn(
                      "grid cursor-pointer items-center gap-3 px-5 py-3 text-sm transition-colors hover:bg-secondary/40",
                      i === activeIndex && "inset-ring-2 inset-ring-ring/50",
                    )}
                  >
                    <span className="text-[13px] text-secondary-foreground tabular-nums">{fmtDateTime(e.createdAt)}</span>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{e.contactName || e.toEmail}</span>
                      {e.contactName && <span className="truncate text-xs text-tertiary-foreground">{e.toEmail}</span>}
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{e.subject || "—"}</span>
                      <span className="truncate text-xs text-tertiary-foreground">
                        {[SOURCES[e.source] ?? humanize(e.source), e.broadcastName].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="truncate text-secondary-foreground">{topicName(catalog, topicOf.get(e.broadcastId) ?? "")}</span>
                    <span className={cn("truncate", e.workspaceName ? "text-secondary-foreground" : "text-tertiary-foreground")}>{e.workspaceName || "—"}</span>
                    <span>
                      <StatusBadge status={e.status} />
                    </span>
                    <span className="text-right font-semibold tabular-nums">{engaged ? fmtCount(e.opensCount) : <span className="font-normal text-tertiary-foreground">—</span>}</span>
                    <span className="text-right font-semibold tabular-nums">{engaged ? fmtCount(e.clicksCount) : <span className="font-normal text-tertiary-foreground">—</span>}</span>
                  </div>
                );
              })}
            </div>
          )}

          {available && items.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3 text-xs text-tertiary-foreground">
              <span>A row opens the email: its body, headers and its delivery, open and click timeline.</span>
              <span className="flex items-center gap-3">
                <span className="flex items-center gap-1">
                  <Kbd>J</Kbd>
                  <Kbd>K</Kbd> move
                </span>
                <span className="flex items-center gap-1">
                  <Kbd>↵</Kbd> open
                </span>
                {next && (
                  <Button variant="outline" size="sm" onClick={() => void more()} disabled={loadingMore}>
                    {loadingMore ? "Loading…" : "Load more"}
                  </Button>
                )}
              </span>
            </div>
          )}
        </Card>
      </div>

      <SentEmailDrawer emailId={open?.id ?? null} title={open?.subject ?? ""} to={open?.toEmail ?? ""} onClose={() => setOpen(null)} />
    </main>
  );
}
