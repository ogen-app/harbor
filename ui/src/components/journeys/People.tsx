"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { UsersThreeIcon } from "@phosphor-icons/react";
import { errorMessage } from "@/components/audience/api";
import { fmtCount } from "@/components/audience/labels";
import { Card, Kbd, Unavailable } from "@/components/feedback/bits";
import { Button } from "@/components/ui/button";
import { SmartFilterBar, type SmartFilterField, type SmartFilterToken } from "@/components/ui/smart-filter-bar";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { listPeople } from "./api";
import { fmtDateTime, STATE_LABEL, StatePill, stepTitle } from "./labels";
import type { EmailTemplate, Journey, JourneyPerson, PersonState } from "./types";

type FieldKey = "person" | "workspace" | "step" | "state";
type Token = SmartFilterToken<FieldKey>;

const STATES = Object.keys(STATE_LABEL) as PersonState[];
const GRID = { gridTemplateColumns: "minmax(14rem,1.5fr) minmax(14rem,2fr) 11rem 9rem" };

// People is where each person is in a journey and when their next email
// goes. State filters on the server; person, workspace and step filter the
// loaded rows, since ogen filters people by state only.
export function People({ journey, templates }: { journey: Journey; templates: Map<string, EmailTemplate> }) {
  const toast = useToast();
  const [tokens, setTokens] = useState<Token[]>([]);
  const [items, setItems] = useState<JourneyPerson[]>([]);
  const [next, setNext] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const state = (tokens.findLast((t) => t.field === "state")?.value ?? "") as PersonState | "";
  // The state a page belongs to: a Load more that answers after it changed
  // is dropped.
  const shown = useRef<string>(state);

  useEffect(() => {
    shown.current = state;
    const ctl = new AbortController();
    // The old filter's cursor belongs to its pages: drop it until the new
    // first page brings its own.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNext("");
    setLoading(true);
    listPeople(journey.id, { state }, ctl.signal)
      .then((r) => {
        setAvailable(r.available);
        setError(r.available ? null : (r.error ?? null));
        setItems(r.items);
        setNext(r.nextPageToken);
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setError(errorMessage(e, "Couldn’t load the people."));
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
    return () => ctl.abort();
  }, [journey.id, state]);

  const more = async () => {
    const at = state;
    setLoadingMore(true);
    try {
      const r = await listPeople(journey.id, { state: at, pageToken: next });
      if (shown.current !== at) return;
      if (!r.available) throw new Error(r.error || "Ogen’s marketing service is unreachable");
      setItems((all) => [...all, ...r.items]);
      setNext(r.nextPageToken);
    } catch (e) {
      if (shown.current === at) toast(errorMessage(e, "Couldn’t load more people."), { tone: "error" });
    } finally {
      setLoadingMore(false);
    }
  };

  const stepIndex = useMemo(() => new Map(journey.steps.map((s, i) => [s.uid, i])), [journey.steps]);
  const stepName = (p: JourneyPerson) => {
    const i = stepIndex.get(p.stepUid);
    return i === undefined
      ? `A removed step (${templates.get(p.templateKey)?.subject || p.templateKey})`
      : `${i + 1} · ${stepTitle(journey.steps[i], templates)}`;
  };

  const fields = useMemo<SmartFilterField<FieldKey>[]>(
    () => [
      { key: "person", label: "Person", type: "text", operators: ["contains"], valuePlaceholder: "name or email" },
      { key: "workspace", label: "Workspace", type: "text", operators: ["contains"], valuePlaceholder: "workspace name" },
      {
        key: "step",
        label: "Step",
        type: "enum",
        operators: ["is"],
        options: journey.steps.map((s) => s.uid),
        optionLabel: (uid) => `${(stepIndex.get(uid) ?? 0) + 1} · ${stepTitle(journey.steps[stepIndex.get(uid) ?? 0], templates)}`,
        displayValue: (uid) => `step ${(stepIndex.get(uid) ?? 0) + 1}`,
      },
      { key: "state", label: "State", type: "enum", operators: ["is"], options: STATES, optionLabel: (s) => STATE_LABEL[s as PersonState], displayValue: (s) => STATE_LABEL[s as PersonState] },
    ],
    [journey.steps, stepIndex, templates],
  );

  // The state token is the server's; keep one, the latest.
  const setFilter = (t: Token[]) => {
    const states = t.filter((x) => x.field === "state");
    setTokens(states.length > 1 ? [...t.filter((x) => x.field !== "state"), states.at(-1)!] : t);
  };

  const rows = useMemo(() => {
    const has = (f: FieldKey) => tokens.filter((t) => t.field === f);
    const person = has("person").map((t) => t.value.toLowerCase());
    const workspace = has("workspace").map((t) => t.value.toLowerCase());
    const steps = has("step").map((t) => t.value);
    return items.filter(
      (p) =>
        person.every((q) => `${p.name} ${p.email}`.toLowerCase().includes(q)) &&
        workspace.every((q) => p.tenantName.toLowerCase().includes(q)) &&
        (steps.length === 0 || steps.includes(p.stepUid)),
    );
  }, [items, tokens]);
  const localFilter = tokens.some((t) => t.field !== "state");

  return (
    <Card>
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <h2 className="text-sm font-medium">People in {journey.name}</h2>
        <span className="text-[12px] text-tertiary-foreground tabular-nums">
          {fmtCount(journey.stats.waiting)} in it now · {fmtCount(journey.stats.sent)} emails sent
        </span>
      </div>
      <div className="border-b border-border p-3">
        <SmartFilterBar fields={fields} tokens={tokens} onTokensChange={setFilter} emptyPlaceholder="Filter by person, workspace, step or state…" />
      </div>
      {loading && items.length === 0 ? (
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
          <UsersThreeIcon className="size-8 text-quaternary" />
          <p className="text-sm text-tertiary-foreground">{tokens.length ? "Nobody matches." : "Nobody has entered this journey yet."}</p>
        </div>
      ) : (
        <div role="table" aria-label="People" className={cn("divide-y divide-border overflow-x-auto", loading && "opacity-60")}>
          <div role="row" style={GRID} className="grid items-center gap-3 px-5 py-2.5">
            {["Person", "Current step", "Next email", "State"].map((h) => (
              <span key={h} className="truncate text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">
                {h}
              </span>
            ))}
          </div>
          {rows.map((p) => (
            <div key={p.userId} role="row" style={GRID} className="grid items-center gap-3 px-5 py-3 text-sm">
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{p.name || p.email}</span>
                <span className="truncate text-xs text-tertiary-foreground">{p.tenantName || p.email}</span>
              </span>
              <span className="truncate text-secondary-foreground">{stepName(p)}</span>
              <span className="text-secondary-foreground tabular-nums" title={p.state === "waiting" ? undefined : `Ran ${fmtDateTime(p.at)}`}>
                {p.state === "waiting" ? fmtDateTime(p.at) : <span className="text-tertiary-foreground">—</span>}
              </span>
              <span>
                <StatePill state={p.state} />
              </span>
            </div>
          ))}
        </div>
      )}
      {available && items.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3 text-xs text-tertiary-foreground">
          <span>
            {localFilter ? `${fmtCount(rows.length)} of ${fmtCount(items.length)} loaded match` : `${fmtCount(items.length)} shown`}
            {next && localFilter ? ". Load more to search further." : ""}
          </span>
          <span className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <Kbd>/</Kbd> filter
            </span>
            {next && (
              <Button variant="outline" size="sm" onClick={() => void more()} disabled={loadingMore || loading}>
                {loadingMore ? "Loading…" : "Load more"}
              </Button>
            )}
          </span>
        </div>
      )}
    </Card>
  );
}
