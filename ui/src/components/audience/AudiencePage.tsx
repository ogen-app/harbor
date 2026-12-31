"use client";

import { useCallback, useEffect, useState } from "react";
import { UploadSimpleIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ContactQuery } from "./api";
import { ContactsTab } from "./ContactsTab";
import { ImportDialog } from "./ImportDialog";
import { fmtCount } from "./labels";
import { ListsTab } from "./ListsTab";
import { SuppressionsTab } from "./SuppressionsTab";
import { TopicsTab } from "./TopicsTab";
import type { Condition } from "./types";
import { useAudienceData } from "./useCatalog";

type TabKey = "contacts" | "lists" | "topics" | "suppressions";

const TABS: { key: TabKey; label: string }[] = [
  { key: "contacts", label: "Contacts" },
  { key: "lists", label: "Lists & segments" },
  { key: "topics", label: "Topics" },
  { key: "suppressions", label: "Suppressions" },
];

const NO_QUERY: ContactQuery = { conditions: [], q: "", audience: "" };

// The page keeps its view in the URL (?tab=…, the Contacts filter, the open
// segment), so a link such as "Open all in Contacts" is shareable and the
// static export needs no dynamic routes.
function parseURL(search: string): { tab: TabKey; query: ContactQuery; segment: string | null } {
  const qs = new URLSearchParams(search);
  const tab = TABS.find((t) => t.key === qs.get("tab"))?.key ?? "contacts";
  let conditions: Condition[] = [];
  try {
    const raw = qs.get("filters");
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (Array.isArray(parsed)) {
      conditions = parsed.filter(
        (c): c is Condition => !!c && typeof c.field === "string" && typeof c.op === "string" && Array.isArray(c.values),
      );
    }
  } catch {
    // A malformed link just opens unfiltered.
  }
  return {
    tab,
    query: { conditions, q: qs.get("q") ?? "", audience: qs.get("audience") ?? "" },
    segment: qs.get("segment"),
  };
}

function writeURL(tab: TabKey, query: ContactQuery, segment: string | null) {
  const qs = new URLSearchParams();
  if (tab !== "contacts") qs.set("tab", tab);
  if (tab === "contacts") {
    if (query.conditions.length) qs.set("filters", JSON.stringify(query.conditions));
    if (query.q) qs.set("q", query.q);
    if (query.audience) qs.set("audience", query.audience);
  }
  if (tab === "lists" && segment) qs.set("segment", segment);
  const next = `${window.location.pathname}${qs.toString() ? `?${qs}` : ""}`;
  if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, "", next);
}

// AudiencePage is the /audience body: who can get marketing email and what
// each person agreed to (CON-662).
export function AudiencePage() {
  const data = useAudienceData();
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<TabKey>("contacts");
  const [query, setQuery] = useState<ContactQuery>(NO_QUERY);
  // Bumped when another tab opens Contacts with a filter, so the tab starts
  // over from it.
  const [contactsSeed, setContactsSeed] = useState(0);
  const [segment, setSegment] = useState<string | null>(null);
  const [segmentDraft, setSegmentDraft] = useState<Condition[] | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => {
    const u = parseURL(window.location.search);
    // Read the URL once, after mount (the page is a static shell).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTab(u.tab);
    setQuery(u.query);
    setSegment(u.segment);
    setReady(true);
  }, []);

  useEffect(() => {
    if (ready) writeURL(tab, query, segment);
  }, [ready, tab, query, segment]);

  const openContacts = useCallback((q: ContactQuery) => {
    setQuery(q);
    setContactsSeed((n) => n + 1);
    setTab("contacts");
  }, []);

  const newSegment = useCallback((conditions: Condition[] | null) => {
    setSegmentDraft(conditions);
    setSegment("new");
    setTab("lists");
  }, []);

  const counts: Partial<Record<TabKey, number>> = {
    contacts: data.totals?.all,
    lists: data.available ? data.catalog.lists.length : undefined,
    topics: data.available ? data.catalog.topics.filter((t) => !t.archivedAt).length : undefined,
  };

  return (
    <main className="flex flex-1 flex-col overflow-auto">
      <header className="flex h-20 shrink-0 items-center justify-between border-b border-border px-6">
        <div className="flex flex-col">
          <span className="text-xs text-tertiary-foreground">Marketing</span>
          <h1 className="font-display text-2xl font-medium leading-tight">Audience</h1>
        </div>
        <Button variant="outline" size="sm" onClick={() => setImportOpen(true)} disabled={!data.available}>
          <UploadSimpleIcon className="size-4" />
          Import CSV
        </Button>
      </header>

      <div className="space-y-6 p-6">
        <div role="tablist" className="flex gap-6 overflow-x-auto border-b border-border">
          {TABS.map((t) => {
            const n = counts[t.key];
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={t.key === tab}
                onClick={() => {
                  setTab(t.key);
                  if (t.key === "lists") setSegment(null);
                }}
                className={cn(
                  "relative -mb-px flex shrink-0 cursor-pointer items-center gap-2 border-b-2 py-3 text-sm whitespace-nowrap transition-colors outline-none",
                  t.key === tab
                    ? "border-foreground font-semibold text-foreground"
                    : "border-transparent font-medium text-tertiary-foreground hover:text-secondary-foreground",
                )}
              >
                {t.label}
                {n !== undefined && (
                  <span className="rounded-full bg-secondary px-1.5 text-[11px] leading-4 text-tertiary-foreground tabular-nums">
                    {fmtCount(n)}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {!ready ? null : tab === "contacts" ? (
          <ContactsTab
            key={contactsSeed}
            data={data}
            initial={query}
            onQueryChange={setQuery}
            onSaveSegment={newSegment}
          />
        ) : tab === "lists" ? (
          <ListsTab
            data={data}
            segment={segment}
            draft={segmentDraft}
            onOpenSegment={(id) => {
              setSegmentDraft(null);
              setSegment(id);
            }}
            onOpenContacts={openContacts}
          />
        ) : tab === "topics" ? (
          <TopicsTab data={data} />
        ) : (
          <SuppressionsTab available={data.available} onChanged={data.reload} />
        )}
      </div>

      <ImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        data={data}
        onImported={(listId) => {
          data.reload();
          if (listId) openContacts({ ...NO_QUERY, audience: listId });
        }}
      />
    </main>
  );
}
