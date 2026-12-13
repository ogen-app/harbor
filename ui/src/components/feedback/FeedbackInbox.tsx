"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowsMergeIcon, ChartBarIcon, GearSixIcon, KeyboardIcon, TagIcon, TrayIcon, XIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/components/auth/AuthProvider";
import { useRowKeyboardNav } from "@/lib/useRowKeyboardNav";
import { cn } from "@/lib/utils";
import { EMPTY_FILTER, assign, countFeedback, errorMessage, filterQuery, listFeedback, setTags } from "./api";
import { Card, Kbd, Unavailable } from "./bits";
import { FeedbackFilterBar, type FilterToken, filterToTokens, tokensToFilter } from "./FeedbackFilterBar";
import { FeedbackHeaderRow, FeedbackRows, FEEDBACK_GRID, SkeletonRows } from "./FeedbackTable";
import { MAX_TAGS, byText } from "./labels";
import { AssignMenu, MenuButton, StatusMenu, TagPopover } from "./Menus";
import { SettingsDrawer } from "./SettingsDrawer";
import { rememberNav } from "./nav";
import { ShortcutsDialog, useTriageKeys } from "./useTriageKeys";
import { useStatusFlow } from "./useStatusFlow";
import type { FeedbackFilter, FeedbackSort, FeedbackStatus, FeedbackSummary } from "./types";
import * as lin from "./linear/api";
import { CreateIssueDrawer } from "./linear/CreateIssueDrawer";
import { LinearIssuesTab } from "./linear/LinearIssuesTab";
import { summariesFor } from "./linear/LinearCard";
import { LinkIssueDrawer } from "./linear/LinkIssueDrawer";
import type { LinearStatus } from "./linear/types";
import { usePolled } from "./linear/usePolled";

type TabKey = "inbox" | "in_review" | "backlog" | "in_development" | "done" | "rejected" | "all" | "linear";

const TABS: { key: TabKey; label: string; statuses: FeedbackStatus[]; sort: FeedbackSort }[] = [
  { key: "inbox", label: "Inbox", statuses: ["new"], sort: "received_asc" },
  { key: "in_review", label: "In review", statuses: ["in_review"], sort: "received_desc" },
  { key: "backlog", label: "Backlog", statuses: ["backlog"], sort: "received_desc" },
  { key: "in_development", label: "In development", statuses: ["in_development"], sort: "received_desc" },
  { key: "done", label: "Done", statuses: ["done"], sort: "updated_desc" },
  { key: "rejected", label: "Rejected", statuses: ["rejected"], sort: "updated_desc" },
  { key: "all", label: "All", statuses: [], sort: "received_desc" },
  // The Linear issues tab shows issues, not feedback; statuses don't apply.
  { key: "linear", label: "Linear issues", statuses: [], sort: "received_desc" },
];

const SORTS: { key: FeedbackSort; label: string }[] = [
  { key: "received_asc", label: "Oldest first" },
  { key: "received_desc", label: "Newest first" },
  { key: "updated_desc", label: "Recently updated" },
];

const PAGE = 50;

// Ogen takes at most this many ids in one write.
const MAX_SELECTED = 100;

// parseURL reads the tab, sort and filter the inbox keeps in its URL.
function parseURL(search: string): { tab: TabKey; sort: FeedbackSort | ""; filter: FeedbackFilter } {
  const qs = new URLSearchParams(search);
  const tab = (TABS.find((t) => t.key === qs.get("tab"))?.key ?? "inbox") as TabKey;
  const sort = (SORTS.find((s) => s.key === qs.get("sort"))?.key ?? "") as FeedbackSort | "";
  const yn = (v: string | null) => (v === "true" || v === "false" ? v : "");
  return {
    tab,
    sort,
    filter: {
      ...EMPTY_FILTER,
      types: qs.getAll("type"),
      sources: qs.getAll("source"),
      tenant: qs.get("tenant") ?? "",
      tiers: qs.getAll("tier"),
      groups: qs.getAll("group"),
      assignee: qs.get("assignee") ?? "",
      hasIssue: yn(qs.get("hasIssue")),
      issueKey: qs.get("issueKey") ?? "",
      hasAttachments: yn(qs.get("hasAttachments")),
      ratingMin: qs.get("ratingMin") ?? "",
      tags: qs.getAll("tag"),
      q: qs.get("q") ?? "",
      since: (qs.get("from") ?? "").slice(0, 10),
    },
  };
}

function writeURL(tab: TabKey, sort: FeedbackSort | "", filter: FeedbackFilter) {
  const qs = filterQuery(filter);
  if (tab !== "inbox") qs.set("tab", tab);
  if (sort) qs.set("sort", sort);
  const next = `${window.location.pathname}${qs.toString() ? `?${qs}` : ""}`;
  if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, "", next);
}

interface ListState {
  loading: boolean;
  available: boolean;
  error: string | null;
  items: FeedbackSummary[];
  nextPageToken: string;
}

const INITIAL: ListState = { loading: true, available: true, error: null, items: [], nextPageToken: "" };

// FeedbackInbox is the /feedback page body: status tabs with counts, the
// filter bar, the table with selection and the bulk bar, keyboard triage,
// and the settings drawer. Tab, sort and filter live in the URL.
export function FeedbackInbox() {
  const router = useRouter();
  const toast = useToast();
  const { user } = useAuth();
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<TabKey>("inbox");
  const [sortOverride, setSortOverride] = useState<FeedbackSort | "">("");
  const [tokens, setTokens] = useState<FilterToken[]>([]);
  const filter = useMemo(() => tokensToFilter(tokens), [tokens]);
  const [list, setList] = useState<ListState>(INITIAL);
  const [counts, setCounts] = useState<{ counts: Record<string, number>; total: number } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loadingMore, setLoadingMore] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const filterRef = useRef<HTMLInputElement>(null);
  // The pending Load more, cancelled when the view changes so its rows never
  // land in another view.
  const moreRequest = useRef<AbortController | null>(null);

  const tabDef = TABS.find((t) => t.key === tab) ?? TABS[0];
  const sort = sortOverride || tabDef.sort;

  // Read the URL once, after mount (the page is a static shell).
  useEffect(() => {
    const u = parseURL(window.location.search);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTab(u.tab);
    setSortOverride(u.sort);
    setTokens(filterToTokens(u.filter));
    setReady(true);
  }, []);

  useEffect(() => {
    if (ready) writeURL(tab, sortOverride, filter);
  }, [ready, tab, sortOverride, filter]);

  // The first page and the tab counts, again whenever the view changes or a
  // write lands (version).
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    moreRequest.current?.abort();
    // The Linear issues tab lists issues, not feedback.
    if (tab !== "linear") {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setList((l) => ({ ...l, loading: l.items.length === 0 }));
      listFeedback(filter, { statuses: tabDef.statuses, sort, pageSize: PAGE }, controller.signal)
        .then((r) =>
          setList({
            loading: false,
            available: r.available,
            error: r.available ? null : (r.error ?? null),
            items: r.items ?? [],
            nextPageToken: r.nextPageToken ?? "",
          }),
        )
        .catch((e: unknown) => {
          if (controller.signal.aborted) return;
          setList((l) => ({ ...l, loading: false, error: errorMessage(e, "Failed to load feedback.") }));
        });
    }
    countFeedback(filter, controller.signal)
      .then((r) => setCounts(r.available ? { counts: r.counts ?? {}, total: r.total ?? 0 } : null))
      .catch(() => {});
    return () => controller.abort();
  }, [ready, tab, filter, tabDef, sort, version]);

  // A new view starts with nothing selected.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelected(new Set());
  }, [tab, filter, sort]);

  // After a refetch, rows that no longer match leave the selection too.
  useEffect(() => {
    const ids = new Set(list.items.map((i) => i.id));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelected((s) => {
      const kept = [...s].filter((id) => ids.has(id));
      return kept.length === s.size ? s : new Set(kept);
    });
  }, [list.items]);

  // Another admin may have triaged meanwhile: refetch when the tab regains
  // focus.
  useEffect(() => {
    const onFocus = () => setVersion((v) => v + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const flow = useStatusFlow(reload);
  const linearStatus = usePolled<LinearStatus>((signal) => lin.getStatus(signal), []);
  const [linearDrawer, setLinearDrawer] = useState<{ kind: "create" | "link"; items: FeedbackSummary[] } | null>(null);
  const linearOn = !!linearStatus.value?.connected;
  // decide opens the status flow for a Linear issue's items.
  const decide = useCallback(
    async (issueKey: string, ids: string[], status: Exclude<FeedbackStatus, "new">) => {
      const rows = await summariesFor(issueKey, ids).catch(() => []);
      if (rows.length > 0) void flow.request(rows, status);
    },
    [flow],
  );

  const items = list.items;
  const open = useCallback(
    (it: FeedbackSummary, compose?: "reply" | "note") => {
      rememberNav(items.map((i) => i.displayId));
      router.push(`/feedback/${encodeURIComponent(it.displayId)}${compose ? `?compose=${compose}` : ""}`);
    },
    [items, router],
  );
  // The Linear issues tab shows issues: the feedback rows (and the keys that
  // act on them) are out of play there.
  const feedbackShown = tab !== "linear";
  const { activeIndex, containerRef } = useRowKeyboardNav({
    count: feedbackShown ? items.length : 0,
    onOpen: (i) => open(items[i]),
  });

  // What an action applies to: the selection, else the highlighted row.
  const targets = useCallback((): FeedbackSummary[] => {
    if (selected.size > 0) return items.filter((i) => selected.has(i.id));
    return activeIndex >= 0 && items[activeIndex] ? [items[activeIndex]] : [];
  }, [selected, items, activeIndex]);

  // withSelection opens a bulk-bar menu from the keyboard: with nothing
  // selected, the highlighted row becomes the selection first, so the bar
  // (and its menu) shows.
  const withSelection = (then: () => void) => {
    if (selected.size === 0) {
      const row = items[activeIndex];
      if (!row) return;
      setSelected(new Set([row.id]));
    }
    // Let the bar mount before its menu opens.
    window.setTimeout(then, 0);
  };

  const toggle = useCallback(
    (id: string) => {
      if (!selected.has(id) && selected.size >= MAX_SELECTED) {
        toast(`Select at most ${MAX_SELECTED} at a time; Ogen takes up to ${MAX_SELECTED} in one go.`, { tone: "error" });
        return;
      }
      setSelected((s) => {
        const n = new Set(s);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
      });
    },
    [selected, toast],
  );

  // selectAll takes the loaded rows, at most MAX_SELECTED of them.
  const selectAll = () => {
    setSelected(new Set(items.slice(0, MAX_SELECTED).map((i) => i.id)));
    if (items.length > MAX_SELECTED) toast(`Selected the first ${MAX_SELECTED}; Ogen takes up to ${MAX_SELECTED} in one go.`);
  };

  const loadMore = async () => {
    if (!list.nextPageToken) return;
    moreRequest.current?.abort();
    const controller = new AbortController();
    moreRequest.current = controller;
    setLoadingMore(true);
    try {
      const r = await listFeedback(
        filter,
        { statuses: tabDef.statuses, sort, pageSize: PAGE, pageToken: list.nextPageToken },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setList((l) => ({ ...l, items: [...l.items, ...(r.items ?? [])], nextPageToken: r.nextPageToken ?? "" }));
    } catch (e) {
      if (!controller.signal.aborted) toast(errorMessage(e, "Couldn’t load more."), { tone: "error" });
    } finally {
      if (moreRequest.current === controller) {
        moreRequest.current = null;
        setLoadingMore(false);
      }
    }
  };

  // Assign is optimistic: the rows change at once and go back on failure.
  const doAssign = async (rows: FeedbackSummary[], email: string) => {
    if (rows.length === 0) return;
    const before = new Map(rows.map((r) => [r.id, r.assigneeEmail]));
    setList((l) => ({ ...l, items: l.items.map((i) => (before.has(i.id) ? { ...i, assigneeEmail: email } : i)) }));
    try {
      await assign(
        rows.map((r) => r.id),
        email,
      );
      toast(email ? `Assigned ${rows.length === 1 ? rows[0].displayId : `${rows.length} items`}.` : "Unassigned.");
      // An assignee filter may no longer match these rows.
      reload();
    } catch (e) {
      setList((l) => ({ ...l, items: l.items.map((i) => (before.has(i.id) ? { ...i, assigneeEmail: before.get(i.id) ?? "" } : i)) }));
      toast(errorMessage(e, "Couldn’t assign."), { tone: "error" });
    }
  };

  // Tagging adds one tag to every target that has room for it, optimistically.
  const doTag = async (rows: FeedbackSummary[], tag: string) => {
    const changing = rows.filter((r) => !r.tags.includes(tag) && r.tags.length < MAX_TAGS);
    if (changing.length === 0) return;
    const next = new Map(changing.map((r) => [r.id, [...r.tags, tag].sort(byText)]));
    setList((l) => ({ ...l, items: l.items.map((i) => (next.has(i.id) ? { ...i, tags: next.get(i.id)! } : i)) }));
    const results = await Promise.allSettled(changing.map((r) => setTags(r.id, next.get(r.id)!)));
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed > 0) {
      toast(`Couldn’t tag ${failed} of ${changing.length}.`, { tone: "error" });
      reload();
    } else {
      toast(`Tagged ${changing.length === 1 ? changing[0].displayId : `${changing.length} items`} “${tag}”.`);
    }
  };

  useTriageKeys(
    {
      x: () => {
        const row = items[activeIndex];
        if (row) toggle(row.id);
      },
      a: () => {
        const rows = targets();
        if (user?.email && rows.length) void doAssign(rows, user.email);
      },
      s: () => withSelection(() => setStatusOpen(true)),
      t: () => withSelection(() => setTagOpen(true)),
      m: () => void flow.request(targets(), "duplicate"),
      r: () => items[activeIndex] && open(items[activeIndex], "reply"),
      n: () => items[activeIndex] && open(items[activeIndex], "note"),
      c: () => linearOn && targets().length > 0 && setLinearDrawer({ kind: "create", items: targets() }),
      l: () => linearOn && targets().length > 0 && setLinearDrawer({ kind: "link", items: targets() }),
      "?": () => setShortcutsOpen(true),
    },
    ready && feedbackShown,
  );

  const tabCount = (t: (typeof TABS)[number]) =>
    !counts || t.key === "linear" ? null : t.key === "all" ? counts.total : (counts.counts[t.statuses[0]] ?? 0);
  const total = tabCount(tabDef);
  const allState: boolean | "indeterminate" =
    selected.size === 0 ? false : selected.size === Math.min(items.length, MAX_SELECTED) ? true : "indeterminate";
  const filtered = tokens.length > 0;
  const sortLabel = SORTS.find((s) => s.key === sort)?.label.toLowerCase() ?? "";
  const selectedRows = items.filter((i) => selected.has(i.id));
  const allTags = useMemo(() => [...new Set(items.flatMap((i) => i.tags))].sort(byText), [items]);

  return (
    <main className="flex flex-1 flex-col overflow-auto">
      <header className="flex h-20 shrink-0 items-center justify-between border-b border-border px-6">
        <h1 className="font-display text-2xl font-medium">Feedback</h1>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="smIcon" aria-label="Keyboard shortcuts" onClick={() => setShortcutsOpen(true)}>
            <KeyboardIcon className="size-4" />
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/feedback/insights">
              <ChartBarIcon className="size-4" />
              Insights
            </Link>
          </Button>
          <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
            <GearSixIcon className="size-4" />
            Settings
          </Button>
        </div>
      </header>

      <div className="space-y-6 p-6">
        <div role="tablist" className="flex gap-6 overflow-x-auto border-b border-border">
          {TABS.filter((t) => t.key !== "linear" || linearStatus.value?.configured).map((t) => {
            const n = tabCount(t);
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={t.key === tab}
                onClick={() => {
                  setTab(t.key);
                  setSortOverride("");
                }}
                className={cn(
                  "relative -mb-px flex shrink-0 cursor-pointer items-center gap-2 border-b-2 py-3 text-sm whitespace-nowrap transition-colors outline-none",
                  t.key === tab
                    ? "border-foreground font-semibold text-foreground"
                    : "border-transparent font-medium text-tertiary-foreground hover:text-secondary-foreground",
                )}
              >
                {t.label}
                {n !== null && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 text-[11px] leading-4 tabular-nums",
                      t.key === "inbox" && n > 0 ? "bg-foreground text-primary" : "bg-secondary text-tertiary-foreground",
                    )}
                  >
                    {n.toLocaleString()}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {tab === "linear" ? (
          <LinearIssuesTab status={linearStatus.value} decide={(k, ids, st) => void decide(k, ids, st)} version={version} />
        ) : (
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
              <h2 className="text-sm font-medium text-foreground">
                {tabDef.label}
                <span className="font-normal text-tertiary-foreground">
                  {" "}
                  · {tab === "inbox" ? "New items" : tab === "all" ? "Every status" : "Items"} · {sortLabel}
                </span>
              </h2>
              <div className="flex items-center gap-3">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <MenuButton>Sort</MenuButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-48">
                    <DropdownMenuRadioGroup value={sort} onValueChange={(v) => setSortOverride(v as FeedbackSort)}>
                      {SORTS.map((s) => (
                        <DropdownMenuRadioItem key={s.key} value={s.key}>
                          {s.label}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>

            <div className="border-b border-border px-6 py-3">
              <FeedbackFilterBar tokens={tokens} onTokensChange={setTokens} inputRef={filterRef} />
            </div>

            {list.loading ? (
              <SkeletonRows />
            ) : !list.available ? (
              <Unavailable error={list.error ?? undefined} />
            ) : list.error ? (
              <p className="p-6 text-sm text-destructive">{list.error}</p>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center gap-3 p-12 text-center">
                <TrayIcon className="size-8 text-quaternary" />
                <p className="text-sm text-tertiary-foreground">
                  {tab === "inbox" && !filtered ? "Nothing new. Nice." : "No feedback matches."}
                </p>
                {tab !== "all" && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setTab("all");
                      setSortOverride("");
                    }}
                  >
                    Show all feedback
                  </Button>
                )}
              </div>
            ) : (
              <div ref={containerRef} role="table" aria-label="Feedback" className="divide-y divide-border">
                {selected.size > 0 ? (
                  <div className={cn(FEEDBACK_GRID, "bg-secondary/60 px-6 py-2")}>
                    <span className="col-span-full flex flex-wrap items-center gap-2">
                      <span className="mr-2 text-sm font-semibold">{selected.size} selected</span>
                      <StatusMenu
                        open={statusOpen}
                        onOpenChange={setStatusOpen}
                        onPick={(s) => void flow.request(selectedRows, s)}
                        trigger={<MenuButton shortcut="S">Set status</MenuButton>}
                      />
                      <AssignMenu
                        open={assignOpen}
                        onOpenChange={setAssignOpen}
                        onPick={(email) => void doAssign(selectedRows, email)}
                        trigger={<MenuButton shortcut="A">Assign</MenuButton>}
                      />
                      <TagPopover
                        open={tagOpen}
                        onOpenChange={setTagOpen}
                        suggestions={allTags}
                        onAdd={(t) => void doTag(selectedRows, t)}
                        trigger={
                          <Button variant="outline" size="sm">
                            <TagIcon className="size-3.5" />
                            Tag
                            <Kbd>T</Kbd>
                          </Button>
                        }
                      />
                      {linearOn && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <MenuButton>Link to Linear issue</MenuButton>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start" className="min-w-52">
                            <DropdownMenuRadioGroup value="">
                              <DropdownMenuRadioItem value="create" onSelect={() => setLinearDrawer({ kind: "create", items: selectedRows })}>
                                Create new… <Kbd>C</Kbd>
                              </DropdownMenuRadioItem>
                              <DropdownMenuRadioItem value="link" onSelect={() => setLinearDrawer({ kind: "link", items: selectedRows })}>
                                Link existing… <Kbd>L</Kbd>
                              </DropdownMenuRadioItem>
                            </DropdownMenuRadioGroup>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                      <Button variant="outline" size="sm" onClick={() => void flow.request(selectedRows, "duplicate")}>
                        <ArrowsMergeIcon className="size-3.5" />
                        Merge
                        <Kbd>M</Kbd>
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                        <XIcon className="size-3.5" />
                        Clear
                      </Button>
                    </span>
                  </div>
                ) : (
                  <FeedbackHeaderRow selectable allState={allState} onToggleAll={selectAll} />
                )}
                <FeedbackRows
                  items={items}
                  selectable
                  selected={selected}
                  onToggle={toggle}
                  activeIndex={activeIndex}
                  onOpen={(it) => open(it)}
                />
              </div>
            )}

            {list.available && !list.loading && items.length > 0 && (
              <div className="flex items-center justify-between gap-3 border-t border-border px-6 py-3 text-xs text-tertiary-foreground">
                <span>
                  {items.length.toLocaleString()} of {(total ?? items.length).toLocaleString()} · J/K to move, X to select, Enter to open, ? for all keys
                </span>
                {list.nextPageToken && (
                  <Button variant="outline" size="sm" onClick={loadMore} disabled={loadingMore}>
                    {loadingMore ? "Loading…" : "Load more"}
                  </Button>
                )}
              </div>
            )}
          </Card>
        )}
      </div>

      {flow.node}
      <CreateIssueDrawer
        items={linearDrawer?.kind === "create" ? linearDrawer.items : null}
        onClose={() => setLinearDrawer(null)}
        onCreated={reload}
      />
      <LinkIssueDrawer items={linearDrawer?.kind === "link" ? linearDrawer.items : null} onClose={() => setLinearDrawer(null)} onLinked={reload} />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      <SettingsDrawer open={settingsOpen} onOpenChange={setSettingsOpen} />
    </main>
  );
}
