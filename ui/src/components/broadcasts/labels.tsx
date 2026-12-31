"use client";

import { useEffect, useState } from "react";
import { CheckCircleIcon, CircleDashedIcon, ClockIcon, PaperPlaneTiltIcon, StopCircleIcon } from "@phosphor-icons/react";
import { listAudiences, listTopics } from "@/components/audience/api";
import type { Audience, Topic } from "@/components/audience/types";
import { cn } from "@/lib/utils";
import type { Broadcast, BroadcastStatus } from "./types";

// Words, glyphs and the catalog the Broadcasts screens share.

export const STATUS_LABEL: Record<BroadcastStatus, string> = {
  draft: "Draft",
  scheduled: "Scheduled",
  sending: "Sending",
  sent: "Sent",
  stopped: "Stopped",
};

const STATUS_STYLE: Record<BroadcastStatus, { tone: string; Icon: typeof CheckCircleIcon }> = {
  draft: { tone: "bg-neutral-400/20 text-secondary-foreground", Icon: CircleDashedIcon },
  scheduled: { tone: "bg-sky-500/15 text-sky-800", Icon: ClockIcon },
  sending: { tone: "bg-amber-500/15 text-amber-800", Icon: PaperPlaneTiltIcon },
  sent: { tone: "bg-emerald-500/15 text-emerald-800", Icon: CheckCircleIcon },
  stopped: { tone: "bg-red-500/12 text-red-800", Icon: StopCircleIcon },
};

// StatusPill is a broadcast's state as a glyph plus a word.
export function StatusPill({ status, className }: { status: BroadcastStatus; className?: string }) {
  const s = STATUS_STYLE[status] ?? STATUS_STYLE.draft;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full py-0.5 pr-2 pl-1.5 text-[11px] leading-4 font-semibold whitespace-nowrap",
        s.tone,
        className,
      )}
    >
      <s.Icon className="size-3" weight="bold" aria-hidden />
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export function fmtPct(rate: number, digits = 0): string {
  if (!Number.isFinite(rate)) return "—";
  return `${(rate * 100).toFixed(digits)}%`;
}

export function fmtKB(bytes: number): string {
  return `${Math.round(bytes / 1024)} KB`;
}

// sendsAt is when a broadcast goes, or went, out.
export function sendsAt(b: Broadcast): string | null {
  return b.startedAt ?? b.scheduledAt;
}

// MarketingCatalog is the topics and audiences a broadcast picks from.
export interface MarketingCatalog {
  topics: Topic[];
  audiences: Audience[];
  available: boolean;
  loaded: boolean;
}

export function useMarketingCatalog(): MarketingCatalog {
  const [state, setState] = useState<MarketingCatalog>({ topics: [], audiences: [], available: true, loaded: false });
  useEffect(() => {
    const ctl = new AbortController();
    Promise.all([listTopics(ctl.signal), listAudiences(ctl.signal)])
      .then(([t, a]) => setState({ topics: t.items, audiences: a.items, available: t.available && a.available, loaded: true }))
      .catch(() => {
        if (!ctl.signal.aborted) setState({ topics: [], audiences: [], available: false, loaded: true });
      });
    return () => ctl.abort();
  }, []);
  return state;
}

export function topicName(c: MarketingCatalog, key: string): string {
  if (!key) return "—";
  return c.topics.find((t) => t.key === key)?.name ?? key;
}

export function audienceName(c: MarketingCatalog, id: string): string {
  if (!id) return "—";
  return c.audiences.find((a) => a.id === id)?.name ?? "A deleted audience";
}

// ogenMessage makes one of ogen's validation messages readable: "marketing:
// invalid broadcast input: block button (3f2…): label is required" reads
// "Button: label is required".
export function ogenMessage(msg: string, typeName: (t: string) => string): string {
  const m = msg.replace(/^marketing: invalid broadcast input: /, "");
  const block = /^block (\w+)(?: \([^)]*\))?: (.*)$/.exec(m);
  if (block) return `${typeName(block[1])}: ${block[2]}`;
  return m.replace(/^content: /, "Content: ");
}
