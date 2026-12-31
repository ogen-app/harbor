"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EnvelopeSimpleIcon } from "@phosphor-icons/react";
import { Card, Kbd, Unavailable } from "@/components/feedback/bits";
import { errorMessage } from "@/components/audience/api";
import { fmtCount } from "@/components/audience/labels";
import { Button } from "@/components/ui/button";
import { SmartFilterBar, type SmartFilterField, type SmartFilterToken } from "@/components/ui/smart-filter-bar";
import { useToast } from "@/components/ui/toast";
import { useRowKeyboardNav } from "@/lib/useRowKeyboardNav";
import { cn } from "@/lib/utils";
import { createBroadcast, listBroadcasts } from "./api";
import { audienceName, fmtDateTime, fmtPct, fmtTime, sendsAt, StatusPill, topicName, type MarketingCatalog } from "./labels";
import { ReleasePicker } from "./ReleasePicker";
import type { Broadcast, BroadcastStatus } from "./types";

type TabKey = "all" | "drafts" | "scheduled" | "sent";

const TABS: { key: TabKey; label: string; statuses: BroadcastStatus[] | null }[] = [
  { key: "all", label: "All", statuses: null },
  { key: "drafts", label: "Drafts", statuses: ["draft"] },
  { key: "scheduled", label: "Scheduled", statuses: ["scheduled", "sending"] },
  { key: "sent", label: "Sent", statuses: ["sent", "stopped"] },
];

type FieldKey = "name" | "topic" | "audience" | "label" | "sent";
type Token = SmartFilterToken<FieldKey>;

const GRID = { gridTemplateColumns: "minmax(14rem,2.2fr) 7rem minmax(9rem,1.4fr) minmax(8rem,1fr) 8rem 6rem 5rem 5rem" };

// BroadcastsList is the /broadcasts table: drafts, scheduled and sent in one
// list, filtered in the browser (there are tens of broadcasts, not thousands).
export function BroadcastsList({
  catalog,
  onOpen,
}: {
  catalog: MarketingCatalog;
  onOpen: (b: Broadcast) => void;
}) {
  const toast = useToast();
  const [items, setItems] = useState<Broadcast[]>([]);
  const [loading, setLoading] = useState(true);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>("all");
  const [tokens, setTokens] = useState<Token[]>([]);
  const [releasesOpen, setReleasesOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const filterRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const ctl = new AbortController();
    (async () => {
      try {
        // Page through everything: the tabs count all of it.
        const all: Broadcast[] = [];
        let token = "";
        do {
          const page = await listBroadcasts({ pageToken: token || undefined }, ctl.signal);
          if (!page.available) {
            setAvailable(false);
            setError(page.error ?? null);
            return;
          }
          all.push(...page.items);
          token = page.nextPageToken;
        } while (token);
        setItems(all);
        setAvailable(true);
      } catch (e) {
        if (!ctl.signal.aborted) setError(errorMessage(e, "Couldn’t load the broadcasts."));
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    })();
    return () => ctl.abort();
  }, []);

  const labels = useMemo(() => [...new Set(items.map((b) => b.label).filter(Boolean))].sort(), [items]);

  const fields = useMemo<SmartFilterField<FieldKey>[]>(
    () => [
      { key: "name", label: "Name", type: "text", operators: ["contains"], valuePlaceholder: "name or subject" },
      {
        key: "topic",
        label: "Topic",
        type: "enum",
        operators: ["is"],
        options: catalog.topics.map((t) => t.key),
        optionLabel: (v) => topicName(catalog, v),
        displayValue: (v) => topicName(catalog, v),
      },
      {
        key: "audience",
        label: "Audience",
        type: "enum",
        operators: ["is"],
        options: catalog.audiences.map((a) => a.id),
        optionLabel: (v) => audienceName(catalog, v),
        displayValue: (v) => audienceName(catalog, v),
      },
      { key: "label", label: "Label", type: "enum", operators: ["is"], options: labels },
      { key: "sent", label: "Sent", type: "number", operators: ["within the last"], valuePlaceholder: "days", displayValue: (v) => `${v} days` },
    ],
    [catalog, labels],
  );

  const matches = useCallback(
    (b: Broadcast) => {
      const byField = new Map<FieldKey, Token[]>();
      for (const t of tokens) byField.set(t.field, [...(byField.get(t.field) ?? []), t]);
      for (const [field, ts] of byField) {
        const ok = ts.some((t) => {
          switch (field) {
            case "name":
              return `${b.name} ${b.subject}`.toLowerCase().includes(t.value.toLowerCase());
            case "topic":
              return b.topic === t.value;
            case "audience":
              return b.audienceId === t.value;
            case "label":
              return b.label === t.value;
            case "sent": {
              const days = Number(t.value);
              return !!b.startedAt && Number.isFinite(days) && Date.now() - new Date(b.startedAt).getTime() <= days * 86_400_000;
            }
          }
        });
        if (!ok) return false;
      }
      return true;
    },
    [tokens],
  );

  const filtered = useMemo(() => items.filter(matches), [items, matches]);
  const counts = useMemo(
    () =>
      Object.fromEntries(
        TABS.map((t) => [t.key, t.statuses ? filtered.filter((b) => t.statuses!.includes(b.status)).length : filtered.length]),
      ) as Record<TabKey, number>,
    [filtered],
  );
  const rows = useMemo(() => {
    const statuses = TABS.find((t) => t.key === tab)?.statuses;
    return statuses ? filtered.filter((b) => statuses.includes(b.status)) : filtered;
  }, [filtered, tab]);

  const { activeIndex, containerRef } = useRowKeyboardNav({
    count: releasesOpen ? 0 : rows.length,
    onOpen: (i) => rows[i] && onOpen(rows[i]),
  });

  const newBroadcast = async () => {
    setCreating(true);
    try {
      const b = await createBroadcast({
        name: "Untitled broadcast",
        topic: catalog.topics.find((t) => t.key === "product_updates" && !t.archivedAt)?.key ?? "",
        content: [],
      });
      onOpen(b);
    } catch (e) {
      toast(errorMessage(e, "Couldn’t start a broadcast."), { tone: "error" });
      setCreating(false);
    }
  };

  return (
    <main className="flex flex-1 flex-col overflow-auto">
      <header className="flex h-20 shrink-0 items-center justify-between border-b border-border px-6">
        <div className="flex flex-col">
          <span className="text-xs text-tertiary-foreground">Marketing</span>
          <h1 className="font-display text-2xl leading-tight font-medium">Broadcasts</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setReleasesOpen(true)} disabled={!available}>
            New from release
          </Button>
          <Button variant="defaultInverted" size="sm" onClick={() => void newBroadcast()} disabled={!available || creating}>
            {creating ? "Starting…" : "New broadcast"}
          </Button>
        </div>
      </header>

      <div className="space-y-6 p-6">
        <div role="tablist" className="flex gap-6 overflow-x-auto border-b border-border">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={t.key === tab}
              onClick={() => setTab(t.key)}
              className={cn(
                "relative -mb-px flex shrink-0 cursor-pointer items-center gap-2 border-b-2 py-3 text-sm whitespace-nowrap transition-colors outline-none",
                t.key === tab
                  ? "border-foreground font-semibold text-foreground"
                  : "border-transparent font-medium text-tertiary-foreground hover:text-secondary-foreground",
              )}
            >
              {t.label}
              {!loading && available && (
                <span className="rounded-full bg-secondary px-1.5 text-[11px] leading-4 text-tertiary-foreground tabular-nums">{fmtCount(counts[t.key])}</span>
              )}
            </button>
          ))}
        </div>

        <Card>
          <div className="border-b border-border p-3">
            <SmartFilterBar
              fields={fields}
              tokens={tokens}
              onTokensChange={setTokens}
              inputRef={filterRef}
              emptyPlaceholder="Filter by name, topic, audience, sent date…"
            />
          </div>

          {loading ? (
            <div className="space-y-px p-6">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-10 animate-pulse bg-secondary/60" />
              ))}
            </div>
          ) : !available ? (
            <Unavailable error={error ?? undefined} />
          ) : error ? (
            <p className="p-6 text-sm text-destructive">{error}</p>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center gap-3 p-12 text-center">
              <EnvelopeSimpleIcon className="size-8 text-quaternary" />
              <p className="text-sm text-tertiary-foreground">
                {tokens.length ? "No broadcasts match." : items.length ? "Nothing here." : "No broadcasts yet. Start one, or start the changelog from a release."}
              </p>
              {tokens.length > 0 && (
                <Button variant="outline" size="sm" onClick={() => setTokens([])}>
                  Clear filters
                </Button>
              )}
            </div>
          ) : (
            <div ref={containerRef} role="table" aria-label="Broadcasts" className="divide-y divide-border overflow-x-auto">
              <div role="row" style={GRID} className="grid items-center gap-3 px-6 py-2.5">
                {["Broadcast", "Status", "Audience", "Topic", "Sends at", "Recipients", "Opened", "Clicked"].map((h, i) => (
                  <span key={h} className={cn("truncate text-xs font-semibold tracking-wide text-tertiary-foreground uppercase", i >= 5 && "text-right")}>
                    {h}
                  </span>
                ))}
              </div>
              {rows.map((b, i) => (
                <Row key={b.id} b={b} i={i} active={i === activeIndex} catalog={catalog} onOpen={onOpen} />
              ))}
            </div>
          )}

          {!loading && available && rows.length > 0 && (
            <div className="flex items-center justify-end gap-3 border-t border-border px-6 py-3 text-xs text-tertiary-foreground">
              <span className="flex items-center gap-1">
                <Kbd>J</Kbd>
                <Kbd>K</Kbd> move
              </span>
              <span className="flex items-center gap-1">
                <Kbd>↵</Kbd> open
              </span>
            </div>
          )}
        </Card>
      </div>

      <ReleasePicker open={releasesOpen} onOpenChange={setReleasesOpen} catalog={catalog} onCreated={onOpen} />
    </main>
  );
}

function Row({ b, i, active, catalog, onOpen }: { b: Broadcast; i: number; active: boolean; catalog: MarketingCatalog; onOpen: (b: Broadcast) => void }) {
  const started = b.status === "sending" || b.status === "sent" || b.status === "stopped";
  const audience = catalog.audiences.find((a) => a.id === b.audienceId);
  const when = sendsAt(b);
  const t = b.totals;
  const dash = <span className="text-tertiary-foreground">—</span>;
  return (
    <div
      role="row"
      tabIndex={-1}
      data-row-index={i}
      onClick={() => onOpen(b)}
      style={GRID}
      className={cn(
        "grid cursor-pointer items-center gap-3 px-6 py-3 text-sm transition-colors hover:bg-secondary/40",
        active && "inset-ring-2 inset-ring-ring/50",
      )}
    >
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium text-foreground">{b.name || "Untitled broadcast"}</span>
        <span className="truncate text-xs text-tertiary-foreground">
          {[b.label, b.status === "draft" ? `edited ${editedAgo(b.updatedAt)}` : ""].filter(Boolean).join(" · ") || " "}
        </span>
      </span>
      <span>
        <StatusPill status={b.status} />
      </span>
      <span className="truncate text-secondary-foreground">{b.audienceId ? audienceName(catalog, b.audienceId) : dash}</span>
      <span className="truncate text-secondary-foreground">{b.topic ? topicName(catalog, b.topic) : dash}</span>
      <span className={cn("truncate tabular-nums", when ? "text-secondary-foreground" : "text-tertiary-foreground")}>
        {when ? fmtDateTime(when) : "Not scheduled"}
      </span>
      <span className="text-right tabular-nums">
        {started ? (
          <span className="font-semibold">{fmtCount(t.sent)}</span>
        ) : b.status === "scheduled" && audience ? (
          <span className="text-tertiary-foreground" title="The audience is counted again when it sends.">
            about {fmtCount(audience.memberCount)}
          </span>
        ) : (
          dash
        )}
      </span>
      <span className="text-right font-semibold tabular-nums">{started && t.delivered ? fmtPct(t.opened / t.delivered) : dash}</span>
      <span className="text-right font-semibold tabular-nums">{started && t.delivered ? fmtPct(t.clicked / t.delivered) : dash}</span>
    </div>
  );
}

function editedAgo(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  return d.toDateString() === today.toDateString() ? fmtTime(iso) : fmtDateTime(iso);
}
