"use client";

import { useCallback, useEffect, useState } from "react";
import type { EntryListResponse } from "@/components/tiers-groups/types";
import { countContacts, listAudiences, listTopics } from "./api";
import type { Catalog } from "./labels";
import type { TopicReach } from "./types";

// AudienceData is what every Audience tab reads: the catalog the filters and
// rules pick from, the tab counts, and the reach strip's numbers.
export interface AudienceData {
  catalog: Catalog;
  // False when Ogen's marketing service is unreachable.
  available: boolean;
  error: string | null;
  loading: boolean;
  totals: { all: number; accounts: number; imported: number; topics: TopicReach[] } | null;
  // Bumped by reload(), so views that read contacts refetch after any write.
  version: number;
  reload: () => void;
}

const EMPTY: Catalog = { topics: [], tiers: [], groups: [], lists: [] };

async function entries(url: string, signal: AbortSignal): Promise<{ id: string; name: string }[]> {
  const r = await fetch(url, { signal });
  if (!r.ok) return [];
  const j = (await r.json()) as EntryListResponse;
  return j.available ? (j.entries ?? []).map((e) => ({ id: e.id, name: e.name })) : [];
}

// useAudienceData loads the catalog and counts once, and again on reload()
// (after a write) or when the window regains focus.
export function useAudienceData(): AudienceData {
  const [catalog, setCatalog] = useState<Catalog>(EMPTY);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [totals, setTotals] = useState<AudienceData["totals"]>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const bySource = (source: string) =>
      countContacts({ conditions: [{ field: "source", op: "is", values: [source] }], q: "", audience: "" }, signal);
    Promise.all([
      listTopics(signal),
      listAudiences(signal),
      entries("/api/tiers", signal).catch(() => []),
      entries("/api/groups", signal).catch(() => []),
      countContacts({ conditions: [], q: "", audience: "" }, signal),
      bySource("account"),
      bySource("import"),
    ])
      .then(([topics, audiences, tiers, groups, all, accounts, imported]) => {
        setCatalog({ topics: topics.items, lists: audiences.items, tiers, groups });
        const ok = topics.available && audiences.available && all.available;
        setAvailable(ok);
        setError(ok ? null : (topics.error ?? all.error ?? null));
        setTotals(ok ? { all: all.total, accounts: accounts.total, imported: imported.total, topics: all.topics } : null);
      })
      .catch((e: unknown) => {
        if (signal.aborted) return;
        // A failed load isn't an empty audience: the tabs show the error.
        setAvailable(false);
        setTotals(null);
        setError(e instanceof Error ? e.message : "Couldn’t load the audience.");
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [version]);

  useEffect(() => {
    const onFocus = () => setVersion((v) => v + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { catalog, available, error, loading, totals, version, reload };
}
