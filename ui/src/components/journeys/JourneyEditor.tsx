"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DotsThreeIcon } from "@phosphor-icons/react";
import { errorMessage, listTopics } from "@/components/audience/api";
import { fmtCount } from "@/components/audience/labels";
import type { Topic } from "@/components/audience/types";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { getJourney, listTemplates, setStatus } from "./api";
import { Flow } from "./Flow";
import { fmtDateTime, StatusPill } from "./labels";
import { People } from "./People";
import type { EmailTemplate, Journey, JourneyDetail } from "./types";
import { Versions } from "./Versions";

export type Tab = "flow" | "people" | "versions";

// useStepCatalog loads what a step picks from: the email templates and the
// topics.
function useStepCatalog() {
  const [templates, setTemplates] = useState<Map<string, EmailTemplate>>(new Map());
  const [topics, setTopics] = useState<Topic[]>([]);
  useEffect(() => {
    const ctl = new AbortController();
    listTemplates(ctl.signal)
      .then((r) => setTemplates(new Map(r.templates.map((t) => [t.key, t]))))
      .catch(() => {});
    listTopics(ctl.signal)
      .then((r) => setTopics(r.items))
      .catch(() => {});
    return () => ctl.abort();
  }, []);
  return { templates, topics };
}

// JourneyEditor is one journey: its flow with each step's numbers, the people
// in it and its versions, with pause, resume, go live and archive.
export function JourneyEditor({
  journeyId,
  tab,
  onTab,
  onBack,
}: {
  journeyId: string;
  tab: Tab;
  onTab: (t: Tab) => void;
  onBack: () => void;
}) {
  const toast = useToast();
  const { templates, topics } = useStepCatalog();
  const [detail, setDetail] = useState<JourneyDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [confirm, setConfirm] = useState<"paused" | "live" | "archived" | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ctl = new AbortController();
    getJourney(journeyId, ctl.signal)
      .then((d) => {
        setDetail(d);
        setError(null);
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setError(errorMessage(e, "Couldn’t load the journey."));
      });
    return () => ctl.abort();
  }, [journeyId, version]);

  // A save or status change answers without per-step numbers: read the
  // journey again for them.
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  const change = async (status: "live" | "paused" | "archived") => {
    setBusy(true);
    try {
      await setStatus(journeyId, status);
      toast(status === "paused" ? "Paused. Due steps wait until it’s resumed." : status === "live" ? "It’s live." : "Archived. Every scheduled step is ended.");
      setConfirm(null);
      reload();
    } catch (e) {
      toast(errorMessage(e, "That didn’t work."), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const onSaved = useCallback(
    (j: Journey) => {
      toast(`Saved version ${j.currentVersion}.`);
      reload();
    },
    [reload, toast],
  );

  const j = detail?.journey;
  const canGoLive = !!j && j.currentVersion > 0 && j.steps.length > 0;
  const tabs = useMemo(
    () =>
      [
        { key: "flow" as const, label: "Flow", n: null },
        { key: "people" as const, label: "People", n: j?.stats.waiting ?? null },
        { key: "versions" as const, label: "Versions", n: j?.currentVersion ?? null },
      ],
    [j],
  );

  if (error && !detail) {
    return (
      <main className="flex flex-1 flex-col gap-4 p-6">
        <p className="text-sm text-destructive">{error}</p>
        <Button variant="outline" size="sm" className="self-start" onClick={onBack}>
          Back to journeys
        </Button>
      </main>
    );
  }
  if (!detail || !j) return <main className="flex-1" />;

  const since = j.status === "live" || j.status === "paused" ? ` · ${j.status} since ${fmtDateTime(j.updatedAt)}` : "";

  return (
    <main className="flex flex-1 flex-col overflow-auto">
      <header className="flex h-20 shrink-0 items-center justify-between gap-4 border-b border-border px-6">
        <div className="flex min-w-0 flex-col">
          <span className="flex items-center gap-1 text-xs text-tertiary-foreground">
            Marketing ·
            <button type="button" className="cursor-pointer hover:text-foreground hover:underline" onClick={onBack}>
              Journeys
            </button>
          </span>
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="truncate font-display text-2xl leading-tight font-medium">{j.name}</h1>
            <StatusPill status={j.status} />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="mr-1 text-xs text-tertiary-foreground">{j.currentVersion ? `Version ${j.currentVersion}${since}` : "No version saved"}</span>
          {confirm ? (
            <>
              <Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button
                variant={confirm === "archived" ? "destructiveInverted" : "defaultInverted"}
                size="sm"
                disabled={busy}
                onClick={() => void change(confirm)}
              >
                {confirm === "paused"
                  ? "Pause? Due steps wait until you resume"
                  : confirm === "live"
                    ? "Go live? New workspace owners enter it"
                    : "Archive? Every scheduled step ends, for good"}
              </Button>
            </>
          ) : (
            <>
              {j.status === "live" && (
                <Button variant="outline" size="sm" onClick={() => setConfirm("paused")}>
                  Pause journey
                </Button>
              )}
              {j.status === "paused" && (
                <Button variant="defaultInverted" size="sm" disabled={busy} onClick={() => void change("live")}>
                  Resume
                </Button>
              )}
              {j.status === "draft" && (
                <Button
                  variant="defaultInverted"
                  size="sm"
                  className="disabled:opacity-40"
                  disabled={!canGoLive}
                  title={canGoLive ? undefined : "Save a version with a step first."}
                  onClick={() => setConfirm("live")}
                >
                  Go live
                </Button>
              )}
              {j.status !== "archived" && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="smIcon" aria-label="More">
                      <DotsThreeIcon className="size-4" weight="bold" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setConfirm("archived")} className="text-destructive">
                      Archive journey
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </>
          )}
        </div>
      </header>

      {j.status === "paused" && (
        <div className="border-b border-border bg-amber-500/10 px-6 py-2.5 text-[13px] text-amber-900">
          Paused. Steps that come due wait; {fmtCount(j.stats.waiting)} {j.stats.waiting === 1 ? "person keeps their" : "people keep their"} next email and get it after
          you resume.
        </div>
      )}
      {j.status === "archived" && (
        <div className="border-b border-border bg-secondary px-6 py-2.5 text-[13px] text-secondary-foreground">Archived. Nobody enters it and nothing more is sent.</div>
      )}

      <div className="space-y-6 p-6">
        <div role="tablist" className="flex gap-6 border-b border-border">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => onTab(t.key)}
              className={cn(
                "-mb-px flex cursor-pointer items-center gap-2 border-b-2 py-3 text-sm outline-none",
                tab === t.key ? "border-foreground font-semibold text-foreground" : "border-transparent font-medium text-tertiary-foreground hover:text-foreground",
              )}
            >
              {t.label}
              {t.n !== null && <span className="text-[11px] text-tertiary-foreground tabular-nums">{fmtCount(t.n)}</span>}
            </button>
          ))}
        </div>

        {tab === "flow" ? (
          <Flow key={`${j.id}:${j.currentVersion}`} detail={detail} templates={templates} topics={topics} editable={j.status !== "archived"} onSaved={onSaved} />
        ) : tab === "people" ? (
          <People journey={j} templates={templates} />
        ) : (
          <Versions journey={j} templates={templates} />
        )}
      </div>
    </main>
  );
}
