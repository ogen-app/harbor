"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckIcon,
  DownloadSimpleIcon,
  FunnelSimpleIcon,
  MinusIcon,
  SquareSplitHorizontalIcon,
  UsersThreeIcon,
  XIcon,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { Card, Kbd, Unavailable } from "@/components/feedback/bits";
import { MenuButton } from "@/components/feedback/Menus";
import { useRowKeyboardNav } from "@/lib/useRowKeyboardNav";
import { cn } from "@/lib/utils";
import { addToList, errorMessage, listContacts, updateContactTopics, type ContactQuery } from "./api";
import { AddToListMenu, StatusPill } from "./bits";
import { ContactDrawer } from "./ContactDrawer";
import { ContactsFilterBar, queryToTokens, segmentRules, tokensToQuery, type FilterToken } from "./ContactsFilterBar";
import { ROLE_LABEL, SOURCE_LABEL, STATUS_LABEL, downloadCSV, fmtCount, fmtDate, fmtShortDate, plural } from "./labels";
import type { Audience, Condition, Contact, ContactsResponse, Topic } from "./types";
import type { AudienceData } from "./useCatalog";

const PAGE = 50;
// The most rows Ogen returns in one page.
const MAX_PAGE = 200;
// Harbor takes at most this many contacts in one list write.
const MAX_SELECTED = 1000;

// ── Columns ──────────────────────────────────────────────────────────────────
// Contact is always shown. A topic column is "topic:<key>"; the rest are
// fixed. Visibility is remembered per browser, like /tenants.

type FixedColumn = "workspace" | "tier" | "status" | "added" | "source" | "lastOpened" | "lastActive";
type ColumnKey = FixedColumn | `topic:${string}`;

const FIXED: { key: FixedColumn; label: string; width: string; defaultOn: boolean }[] = [
  { key: "workspace", label: "Workspace", width: "minmax(9rem,1.5fr)", defaultOn: true },
  { key: "tier", label: "Tier", width: "6rem", defaultOn: true },
  { key: "status", label: "Status", width: "8.5rem", defaultOn: true },
  { key: "added", label: "Added", width: "6.5rem", defaultOn: true },
  { key: "source", label: "Source", width: "7.5rem", defaultOn: false },
  { key: "lastOpened", label: "Last opened", width: "6.5rem", defaultOn: false },
  { key: "lastActive", label: "Last active", width: "6.5rem", defaultOn: false },
];

const COLUMNS_STORAGE_KEY = "audience-contacts-hidden-columns";
const DEFAULT_HIDDEN: ColumnKey[] = FIXED.filter((c) => !c.defaultOn).map((c) => c.key);

function readHidden(): Set<ColumnKey> {
  try {
    const raw = window.localStorage.getItem(COLUMNS_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (Array.isArray(parsed)) return new Set(parsed.filter((k): k is ColumnKey => typeof k === "string"));
  } catch {
    // storage unavailable: the defaults apply
  }
  return new Set(DEFAULT_HIDDEN);
}

function writeHidden(hidden: Set<ColumnKey>) {
  try {
    window.localStorage.setItem(COLUMNS_STORAGE_KEY, JSON.stringify([...hidden]));
  } catch {
    // storage unavailable: the choice lasts for this page only
  }
}

// Topic columns in the order the topics are listed; the fixed ones keep
// their places around them.
function columnsFor(topics: Topic[], hidden: Set<ColumnKey>): ColumnKey[] {
  const topicCols = topics.filter((t) => !t.archivedAt).map((t) => `topic:${t.key}` as ColumnKey);
  const order: ColumnKey[] = ["workspace", "tier", ...topicCols, "status", "added", "source", "lastOpened", "lastActive"];
  return order.filter((k) => !hidden.has(k));
}

function columnWidth(k: ColumnKey): string {
  return k.startsWith("topic:") ? "7rem" : (FIXED.find((c) => c.key === k)?.width ?? "6rem");
}

// ── Rows ─────────────────────────────────────────────────────────────────────

// primaryWorkspace is the first owned workspace, else the first one.
function primaryWorkspace(c: Contact) {
  return c.workspaces.find((w) => w.role === "owner") ?? c.workspaces[0];
}

// tierName lists the tiers of the contact's workspaces, the primary one
// first. Harbor sees tier names, not their rank, so it can't pick the highest;
// listing them keeps a contact the Tier filter matched through another
// workspace from reading as the wrong tier.
function tierName(c: Contact): string {
  const first = primaryWorkspace(c);
  const names = [first, ...c.workspaces.filter((w) => w !== first)].map((w) => w?.tierName).filter(Boolean) as string[];
  return [...new Set(names)].join(", ") || "—";
}

function TopicMark({ on, title }: { on: boolean; title: string }) {
  return on ? (
    <CheckIcon className="size-4 text-emerald-700" weight="bold" aria-label={title} />
  ) : (
    <MinusIcon className="size-4 text-quaternary" weight="bold" aria-label={title} />
  );
}

function Cell({ col, contact, topics }: { col: ColumnKey; contact: Contact; topics: Map<string, Topic> }) {
  if (col.startsWith("topic:")) {
    const key = col.slice(6);
    const t = contact.topics.find((x) => x.key === key);
    const name = topics.get(key)?.name ?? key;
    const on = !!t?.subscribed;
    return (
      <span className="flex justify-center">
        <TopicMark on={on} title={`${name}: ${on ? "on" : "off"}`} />
      </span>
    );
  }
  const muted = "truncate text-xs tabular-nums text-tertiary-foreground";
  switch (col as FixedColumn) {
    case "workspace": {
      const w = primaryWorkspace(contact);
      if (!w) return <span className="truncate text-xs text-tertiary-foreground">No workspace</span>;
      const more = contact.workspaces.length - 1;
      return (
        <span className="flex min-w-0 flex-col">
          <span className="truncate" title={w.tenantName}>
            {w.tenantName}
          </span>
          <span className="truncate text-xs text-tertiary-foreground">
            {ROLE_LABEL[w.role] ?? w.role}
            {more > 0 ? ` · ${more} more` : ""}
          </span>
        </span>
      );
    }
    case "tier":
      return (
        <span className="truncate text-secondary-foreground" title={tierName(contact)}>
          {tierName(contact)}
        </span>
      );
    case "status":
      return (
        <span>
          <StatusPill status={contact.status} />
        </span>
      );
    case "added":
      return <span className={muted}>{fmtDate(contact.createdAt)}</span>;
    case "source":
      return <span className="truncate text-secondary-foreground">{SOURCE_LABEL[contact.source] ?? contact.source}</span>;
    case "lastOpened":
      return <span className={muted}>{contact.lastOpenedAt ? fmtShortDate(contact.lastOpenedAt) : "Never"}</span>;
    case "lastActive":
      return <span className={muted}>{contact.lastActiveAt ? fmtShortDate(contact.lastActiveAt) : "Never"}</span>;
  }
}

function headerLabel(col: ColumnKey, topics: Map<string, Topic>): { label: string; title?: string } {
  if (col.startsWith("topic:")) {
    const t = topics.get(col.slice(6));
    return t ? { label: t.name, title: t.name } : { label: col.slice(6) };
  }
  return { label: FIXED.find((c) => c.key === col)?.label ?? col };
}

// exportRows renders contacts as a CSV: the address, the name and what each
// topic is set to, plus the columns an operator usually wants beside them.
function exportRows(contacts: Contact[], topics: Topic[]): string[][] {
  const active = topics.filter((t) => !t.archivedAt);
  const header = ["email", "name", "status", "source", "workspace", "tier", ...active.map((t) => t.key), "added"];
  return [
    header,
    ...contacts.map((c) => [
      c.email,
      c.name,
      STATUS_LABEL[c.status] ?? c.status,
      SOURCE_LABEL[c.source] ?? c.source,
      primaryWorkspace(c)?.tenantName ?? "",
      tierName(c) === "—" ? "" : tierName(c),
      ...active.map((t) => (c.topics.find((x) => x.key === t.key)?.subscribed ? "on" : "off")),
      c.createdAt.slice(0, 10),
    ]),
  ];
}

// loadRows reads at least `want` rows (or every row there is), page after
// page. The first page's answer carries the total and the availability.
async function loadRows(q: ContactQuery, want: number, signal: AbortSignal): Promise<ContactsResponse> {
  const first = await listContacts(q, { pageSize: Math.min(MAX_PAGE, want) }, signal);
  if (!first.available) return first;
  const items = [...(first.items ?? [])];
  let token = first.nextPageToken ?? "";
  while (token && items.length < want) {
    const r = await listContacts(q, { pageSize: Math.min(MAX_PAGE, want - items.length), pageToken: token }, signal);
    // A later page lost to an outage isn't the end of the list.
    if (!r.available) throw new Error(r.error || "Ogen’s marketing service is unreachable");
    items.push(...(r.items ?? []));
    token = r.nextPageToken ?? "";
  }
  return { ...first, items, nextPageToken: token };
}

// ── Reach strip ──────────────────────────────────────────────────────────────

function ReachStrip({ data }: { data: AudienceData }) {
  const totals = data.totals;
  if (!totals) return null;
  const topics = data.catalog.topics.filter((t) => !t.archivedAt);
  const reach = new Map(totals.topics.map((t) => [t.key, t.reach]));
  const other = totals.all - totals.accounts - totals.imported;
  return (
    <div className="grid gap-px overflow-hidden rounded-xl bg-border sm:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]">
      <div className="bg-primary px-5 py-4">
        <div className="text-xs text-tertiary-foreground">All contacts</div>
        <div className="mt-1 font-display text-2xl font-medium tabular-nums">{fmtCount(totals.all)}</div>
        <div className="mt-1 text-xs text-tertiary-foreground">
          {plural(totals.accounts, "account")} · {fmtCount(totals.imported)} imported
          {other > 0 ? ` · ${fmtCount(other)} added by hand` : ""}
        </div>
      </div>
      {topics.map((t) => {
        const n = reach.get(t.key) ?? 0;
        const pct = totals.all > 0 ? Math.round((n / totals.all) * 100) : 0;
        return (
          <div key={t.key} className="bg-primary px-5 py-4" title={t.description || undefined}>
            <div className="truncate text-xs text-tertiary-foreground">{t.name}</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-display text-2xl font-medium tabular-nums">{fmtCount(n)}</span>
              <span className="text-xs text-tertiary-foreground tabular-nums">
                {pct}%{t.subscribeNew ? "" : " · opt-in"}
              </span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
              <div className="h-full rounded-full bg-foreground" style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Tab ──────────────────────────────────────────────────────────────────────

interface ListState {
  loading: boolean;
  available: boolean;
  error: string | null;
  items: Contact[];
  nextPageToken: string;
  total: number | null;
}

const INITIAL: ListState = { loading: true, available: true, error: null, items: [], nextPageToken: "", total: null };

export function ContactsTab({
  data,
  initial,
  onQueryChange,
  onSaveSegment,
}: {
  data: AudienceData;
  initial: ContactQuery;
  onQueryChange: (q: ContactQuery) => void;
  onSaveSegment: (conditions: Condition[]) => void;
}) {
  const toast = useToast();
  const { catalog } = data;
  const [tokens, setTokens] = useState<FilterToken[]>(() => queryToTokens(initial.conditions, initial.q));
  const [audience, setAudience] = useState(initial.audience);
  const query = useMemo<ContactQuery>(() => ({ ...tokensToQuery(tokens), audience }), [tokens, audience]);
  const [list, setList] = useState<ListState>(INITIAL);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loadingMore, setLoadingMore] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<ColumnKey>>(() => new Set(DEFAULT_HIDDEN));
  const filterRef = useRef<HTMLInputElement>(null);
  const moreRequest = useRef<AbortController | null>(null);

  // Restore the column choice after mount (the page is a static shell).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHidden(readHidden());
  }, []);

  useEffect(() => {
    onQueryChange(query);
  }, [query, onQueryChange]);

  // How many rows are loaded, for a refresh to load as many again. Kept in a
  // ref (written after render) so the fetch effect doesn't rerun on Load more.
  const loaded = useRef(0);
  useEffect(() => {
    loaded.current = list.items.length;
  });
  const lastQuery = useRef("");

  useEffect(() => {
    const controller = new AbortController();
    moreRequest.current?.abort();
    // A new filter starts from the first page. A refresh of the same filter
    // (after a write, or on returning to the window) reloads every row that
    // was loaded, so Load more's rows and the selections on them survive.
    const key = JSON.stringify(query);
    const refresh = key === lastQuery.current && loaded.current > 0;
    const want = refresh ? Math.max(PAGE, loaded.current) : PAGE;
    lastQuery.current = key;
    // A refresh that fails keeps the rows on screen (and the selections on
    // them) and says so; only a first load turns into the error state.
    const keepRows = (message: string) => {
      setList((l) => ({ ...l, loading: false }));
      toast(`Couldn’t refresh contacts: ${message}`, { tone: "error" });
    };
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setList((l) => ({ ...l, loading: l.items.length === 0 }));
    loadRows(query, want, controller.signal)
      .then((r) => {
        if (!r.available && refresh) {
          keepRows(r.error ?? "Ogen’s marketing service is unreachable");
          return;
        }
        setList({
          loading: false,
          available: r.available,
          error: r.available ? null : (r.error ?? null),
          items: r.items ?? [],
          nextPageToken: r.nextPageToken ?? "",
          total: r.total ?? null,
        });
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        const message = errorMessage(e, "Couldn’t load contacts.");
        if (refresh) keepRows(message);
        else setList((l) => ({ ...l, loading: false, error: message }));
      });
    return () => controller.abort();
    // data.version moves after any write on the page (drawer, import, lists),
    // so the rows and the count never lag behind it.
  }, [query, data.version, toast]);

  // A new filter starts with nothing selected.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelected(new Set());
  }, [query]);

  // After a refetch, rows that no longer match leave the selection too.
  useEffect(() => {
    const ids = new Set(list.items.map((i) => i.id));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelected((sel) => {
      const kept = [...sel].filter((id) => ids.has(id));
      return kept.length === sel.size ? sel : new Set(kept);
    });
  }, [list.items]);


  const items = list.items;
  const topicMap = useMemo(() => new Map(catalog.topics.map((t) => [t.key, t])), [catalog.topics]);
  const columns = columnsFor(catalog.topics, hidden);
  const grid = { gridTemplateColumns: ["1.25rem", "minmax(13rem,2fr)", ...columns.map(columnWidth)].join(" ") };
  const scopedTo = audience ? catalog.lists.find((l) => l.id === audience) : undefined;

  const { activeIndex, containerRef } = useRowKeyboardNav({
    count: openId ? 0 : items.length,
    onOpen: (i) => setOpenId(items[i]?.id ?? null),
  });

  const toggle = useCallback(
    (id: string) => {
      if (!selected.has(id) && selected.size >= MAX_SELECTED) {
        toast(`Select at most ${fmtCount(MAX_SELECTED)} at a time.`, { tone: "error" });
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

  // x selects the highlighted row, as on /feedback.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "x" || e.metaKey || e.ctrlKey || e.altKey || openId) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest?.('input, textarea, select, [role="combobox"], [role="menu"], [role="dialog"]') || el?.isContentEditable) return;
      const row = items[activeIndex];
      if (!row) return;
      e.preventDefault();
      toggle(row.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items, activeIndex, toggle, openId]);

  const selectAll = () => {
    if (selected.size > 0) {
      setSelected(new Set());
      return;
    }
    setSelected(new Set(items.slice(0, MAX_SELECTED).map((i) => i.id)));
  };

  const loadMore = async () => {
    if (!list.nextPageToken) return;
    moreRequest.current?.abort();
    const controller = new AbortController();
    moreRequest.current = controller;
    setLoadingMore(true);
    try {
      const r = await listContacts(query, { pageSize: PAGE, pageToken: list.nextPageToken }, controller.signal);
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

  const selectedRows = items.filter((i) => selected.has(i.id));

  const doAddToList = async (target: Audience, rows: Contact[]) => {
    try {
      const r = await addToList(
        target.id,
        rows.map((c) => c.id),
      );
      const already = rows.length - r.added;
      toast(`Added ${plural(r.added, "contact")} to ${target.name}${already > 0 ? `; ${fmtCount(already)} already in it` : ""}.`);
      setSelected(new Set());
      data.reload();
    } catch (e) {
      toast(errorMessage(e, "Couldn’t add to the list."), { tone: "error" });
    }
  };

  // Turning a topic off is one write per contact, ten at a time.
  const doTopicOff = async (topic: Topic, rows: Contact[]) => {
    const changing = rows.filter((c) => c.topics.find((t) => t.key === topic.key)?.subscribed);
    if (changing.length === 0) {
      toast(`${topic.name} is already off for ${rows.length === 1 ? "this contact" : "these contacts"}.`);
      return;
    }
    let failed = 0;
    for (let i = 0; i < changing.length; i += 10) {
      const batch = changing.slice(i, i + 10);
      const results = await Promise.allSettled(batch.map((c) => updateContactTopics(c.id, { [topic.key]: false })));
      failed += results.filter((r) => r.status === "rejected").length;
    }
    if (failed > 0) toast(`Couldn’t turn ${topic.name} off for ${fmtCount(failed)} of ${fmtCount(changing.length)}.`, { tone: "error" });
    else toast(`Turned ${topic.name} off for ${plural(changing.length, "contact")}.`);
    setSelected(new Set());
    data.reload();
  };

  // What the open list or segment adds to a new segment: a list becomes a list
  // rule, and a segment that matches all its rules lends them. A segment that
  // matches any of several rules can't be combined with more rules, so it
  // blocks saving rather than widening silently.
  const scope = ((): { conditions: Condition[]; blocked: string | null } => {
    if (!audience) return { conditions: [], blocked: null };
    if (!scopedTo) return { conditions: [], blocked: "The list or segment you’re viewing hasn’t loaded yet." };
    if (scopedTo.kind === "list") return { conditions: [{ field: "list", op: "is", values: [scopedTo.id] }], blocked: null };
    const rules = scopedTo.rules;
    if (rules && rules.match === "any" && rules.conditions.length > 1) {
      return {
        conditions: [],
        blocked: `${scopedTo.name} matches any of its rules, so filters can’t be added to it. Edit that segment instead.`,
      };
    }
    return { conditions: rules?.conditions ?? [], blocked: null };
  })();

  const saveAsSegment = () => {
    if (scope.blocked) {
      toast(scope.blocked, { tone: "error" });
      return;
    }
    const { conditions, dropped } = segmentRules(tokens);
    if (dropped.length > 0) {
      toast(`${dropped.join(", ")} ${dropped.length === 1 ? "is a filter" : "are filters"} only, so the segment leaves ${dropped.length === 1 ? "it" : "them"} out.`);
    }
    onSaveSegment([...scope.conditions, ...conditions]);
  };

  const filtered = tokens.length > 0 || !!audience;
  // A segment needs a rule of its own: a list scope is one; a segment scope
  // alone would only copy that segment.
  const segmentable = !scope.blocked && (segmentRules(tokens).conditions.length > 0 || scopedTo?.kind === "list");
  const segmentHint = scope.blocked ?? (segmentable ? undefined : "Add a filter a segment can use first");
  const allState: boolean | "indeterminate" =
    selected.size === 0 ? false : selected.size === Math.min(items.length, MAX_SELECTED) ? true : "indeterminate";
  const activeTopics = catalog.topics.filter((t) => !t.archivedAt);

  return (
    <div className="space-y-6">
      <ReachStrip data={data} />

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
          <h2 className="text-sm font-medium text-foreground">
            {scopedTo ? scopedTo.name : "All contacts"}
            {list.total !== null && data.totals && (
              <span className="font-normal text-tertiary-foreground">
                {" "}
                · {filtered ? `${fmtCount(list.total)} of ${fmtCount(data.totals.all)}` : fmtCount(list.total)}
              </span>
            )}
          </h2>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={saveAsSegment} disabled={!segmentable && !scope.blocked} title={segmentHint}>
              <FunnelSimpleIcon className="size-4" />
              Save as segment
            </Button>
            <ColumnsPopover topics={activeTopics} hidden={hidden} onChange={(h) => {
              setHidden(h);
              writeHidden(h);
            }} />
          </div>
        </div>

        <div className="space-y-2 border-b border-border px-6 py-3">
          {scopedTo && (
            <span className="inline-flex items-center gap-1.5 rounded-md bg-secondary py-1 pr-1.5 pl-2.5 text-xs">
              <span className="text-secondary-foreground">
                In {scopedTo.kind === "segment" ? "segment" : "list"} <b className="font-semibold text-foreground">{scopedTo.name}</b>
              </span>
              <button
                type="button"
                aria-label="Show all contacts"
                onClick={() => setAudience("")}
                className="inline-flex rounded-full p-0.5 text-tertiary-foreground hover:bg-primary hover:text-foreground"
              >
                <XIcon className="size-3" weight="bold" />
              </button>
            </span>
          )}
          <ContactsFilterBar tokens={tokens} onTokensChange={setTokens} catalog={catalog} inputRef={filterRef} />
        </div>

        {list.loading ? (
          <SkeletonRows grid={grid} columns={columns.length} />
        ) : !list.available || !data.available ? (
          <Unavailable error={list.error ?? data.error ?? undefined} />
        ) : list.error ? (
          <p className="p-6 text-sm text-destructive">{list.error}</p>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-3 p-12 text-center">
            <UsersThreeIcon className="size-8 text-quaternary" />
            <p className="text-sm text-tertiary-foreground">{filtered ? "No contacts match." : "No contacts yet."}</p>
            {filtered && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setTokens([]);
                  setAudience("");
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        ) : (
          <div ref={containerRef} role="table" aria-label="Contacts" className="divide-y divide-border overflow-x-auto">
            {selected.size > 0 ? (
              <div className="flex flex-wrap items-center gap-2 bg-secondary/60 px-6 py-2">
                <span className="mr-2 text-sm font-semibold">{fmtCount(selected.size)} selected</span>
                <AddToListMenu
                  lists={catalog.lists}
                  onPick={(l) => void doAddToList(l, selectedRows)}
                  onCreated={(l) => void doAddToList(l, selectedRows)}
                  trigger={<MenuButton>Add to list</MenuButton>}
                />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <MenuButton>Turn a topic off</MenuButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="min-w-52">
                    <DropdownMenuLabel className="text-xs text-tertiary-foreground">Turn off for {plural(selected.size, "contact")}</DropdownMenuLabel>
                    {activeTopics.map((t) => (
                      <DropdownMenuItem key={t.key} onSelect={() => void doTopicOff(t, selectedRows)}>
                        {t.name}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    downloadContacts(selectedRows, catalog.topics);
                  }}
                >
                  <DownloadSimpleIcon className="size-3.5" />
                  Export CSV
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                  <XIcon className="size-3.5" />
                  Clear selection
                </Button>
              </div>
            ) : (
              <div className="grid items-center gap-3 px-6 py-2.5" style={grid} role="row">
                <Checkbox checked={allState} onCheckedChange={selectAll} aria-label="Select all loaded" />
                <HeaderCell label="Contact" />
                {columns.map((c) => {
                  const h = headerLabel(c, topicMap);
                  return <HeaderCell key={c} label={h.label} title={h.title} center={c.startsWith("topic:")} />;
                })}
              </div>
            )}
            {items.map((c, i) => {
              const on = selected.has(c.id);
              return (
                <div
                  key={c.id}
                  data-row-index={i}
                  role="row"
                  tabIndex={-1}
                  aria-selected={on}
                  onClick={() => setOpenId(c.id)}
                  style={grid}
                  className={cn(
                    "grid cursor-pointer items-center gap-3 px-6 py-3 text-sm transition-colors hover:bg-secondary/40",
                    on && "bg-secondary/60",
                    i === activeIndex && "inset-ring-2 inset-ring-ring/50",
                  )}
                >
                  <Checkbox
                    checked={on}
                    onClick={(e) => e.stopPropagation()}
                    onCheckedChange={() => toggle(c.id)}
                    aria-label={`Select ${c.email}`}
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-medium text-foreground">{c.name || c.email}</span>
                    {c.name && <span className="truncate text-xs text-tertiary-foreground">{c.email}</span>}
                  </span>
                  {columns.map((col) => (
                    <Cell key={col} col={col} contact={c} topics={topicMap} />
                  ))}
                </div>
              );
            })}
          </div>
        )}

        {list.available && !list.loading && items.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-6 py-3 text-xs text-tertiary-foreground">
            <span>
              Showing 1–{fmtCount(items.length)}
              {list.total !== null ? ` of ${fmtCount(list.total)}` : ""}
            </span>
            <span className="flex items-center gap-3">
              <span className="flex items-center gap-1">
                <Kbd>J</Kbd>
                <Kbd>K</Kbd> move
              </span>
              <span className="flex items-center gap-1">
                <Kbd>X</Kbd> select
              </span>
              <span className="flex items-center gap-1">
                <Kbd>↵</Kbd> open
              </span>
              {list.nextPageToken && (
                <Button variant="outline" size="sm" onClick={loadMore} disabled={loadingMore}>
                  {loadingMore ? "Loading…" : "Load more"}
                </Button>
              )}
            </span>
          </div>
        )}
      </Card>

      <ContactDrawer
        id={openId}
        data={data}
        onClose={() => setOpenId(null)}
        onChanged={(updated) => {
          setList((l) => ({ ...l, items: l.items.map((i) => (i.id === updated.id ? updated : i)) }));
          data.reload();
        }}
      />
    </div>
  );
}

function downloadContacts(rows: Contact[], topics: Topic[]) {
  downloadCSV(`contacts-${new Date().toISOString().slice(0, 10)}.csv`, exportRows(rows, topics));
}

function HeaderCell({ label, title, center }: { label: string; title?: string; center?: boolean }) {
  return (
    <span
      title={title}
      className={cn(
        "truncate text-xs font-semibold text-tertiary-foreground",
        // Topic names are the operator's own words; uppercase would hide them.
        center ? "text-center" : "tracking-wide uppercase",
      )}
    >
      {label}
    </span>
  );
}

function SkeletonRows({ grid, columns }: { grid: React.CSSProperties; columns: number }) {
  return (
    <div className="divide-y divide-border">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="grid items-center gap-3 px-6 py-3.5" style={grid}>
          <div className="size-4 animate-pulse rounded-[3px] bg-secondary" />
          <div className="h-3 w-40 animate-pulse rounded bg-secondary" />
          {Array.from({ length: columns }).map((__, j) => (
            <div key={j} className="h-3 w-12 animate-pulse rounded bg-secondary" />
          ))}
        </div>
      ))}
    </div>
  );
}

function ColumnsPopover({
  topics,
  hidden,
  onChange,
}: {
  topics: Topic[];
  hidden: Set<ColumnKey>;
  onChange: (h: Set<ColumnKey>) => void;
}) {
  const all: { key: ColumnKey; label: string }[] = [
    { key: "workspace", label: "Workspace" },
    { key: "tier", label: "Tier" },
    ...topics.map((t) => ({ key: `topic:${t.key}` as ColumnKey, label: t.name })),
    ...FIXED.filter((c) => !["workspace", "tier"].includes(c.key)).map((c) => ({ key: c.key as ColumnKey, label: c.label })),
  ];
  const set = (key: ColumnKey, visible: boolean) => {
    const next = new Set(hidden);
    if (visible) next.delete(key);
    else next.add(key);
    onChange(next);
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="Choose columns" className="gap-2">
          <SquareSplitHorizontalIcon className="size-4" />
          Columns
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-64 p-2">
        <div className="px-1.5 pt-1 pb-2 text-[11px] font-semibold tracking-wide text-tertiary-foreground uppercase">Columns</div>
        <div className="space-y-1">
          <div className="flex items-center gap-2 rounded-md bg-secondary py-2 pr-2.5 pl-2.5 opacity-60">
            <span className="flex-1 truncate text-sm text-foreground">Contact</span>
            <Switch checked disabled onChange={() => {}} label="Contact column is always shown" />
          </div>
          {all.map((c) => (
            <div key={c.key} className="flex items-center gap-2 rounded-md bg-secondary py-2 pr-2.5 pl-2.5">
              <span className="flex-1 truncate text-sm text-foreground">{c.label}</span>
              <Switch checked={!hidden.has(c.key)} onChange={(v) => set(c.key, v)} label={`Show ${c.label}`} />
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
