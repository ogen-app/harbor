"use client";

import { useEffect, useRef, useState } from "react";
import { MagnifyingGlassIcon, ShieldCheckIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { Card, Unavailable } from "@/components/feedback/bits";
import { cn } from "@/lib/utils";
import { deleteSuppression, errorMessage, listSuppressions } from "./api";
import { SUPPRESSION_REASON_LABEL, SUPPRESSION_SOURCE_LABEL, fmtDate, humanize } from "./labels";
import type { Suppression } from "./types";

type Scope = "" | "all" | "marketing";

const SCOPES: { key: Scope; label: string }[] = [
  { key: "", label: "All" },
  { key: "all", label: "Bounces and complaints" },
  { key: "marketing", label: "Unsubscribed" },
];

const GRID = "grid grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1fr)_7rem_17rem] items-center gap-4";

// SuppressionsTab lists the addresses Ogen won't email: bounces and
// complaints block everything, an unsubscribe blocks marketing.
export function SuppressionsTab({ available, onChanged }: { available: boolean; onChanged: () => void }) {
  const toast = useToast();
  const [scope, setScope] = useState<Scope>("");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Suppression[]>([]);
  const [next, setNext] = useState("");
  const [state, setState] = useState<{ loading: boolean; available: boolean; error: string | null }>({
    loading: true,
    available: true,
    error: null,
  });
  const [loadingMore, setLoadingMore] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const more = useRef<AbortController | null>(null);

  // Search as the operator types, a beat after they stop.
  useEffect(() => {
    const t = window.setTimeout(() => setQ(text.trim()), 250);
    return () => window.clearTimeout(t);
  }, [text]);

  useEffect(() => {
    const controller = new AbortController();
    more.current?.abort();
    listSuppressions({ q, scope }, controller.signal)
      .then((r) => {
        setItems(r.items ?? []);
        setNext(r.nextPageToken ?? "");
        setState({ loading: false, available: r.available, error: r.available ? null : (r.error ?? null) });
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setState({ loading: false, available: true, error: errorMessage(e, "Couldn’t load suppressions.") });
      });
    return () => controller.abort();
  }, [q, scope, version]);

  const loadMore = async () => {
    if (!next) return;
    const controller = new AbortController();
    more.current = controller;
    setLoadingMore(true);
    try {
      const r = await listSuppressions({ q, scope, pageToken: next }, controller.signal);
      if (controller.signal.aborted) return;
      setItems((all) => [...all, ...(r.items ?? [])]);
      setNext(r.nextPageToken ?? "");
    } catch (e) {
      if (!controller.signal.aborted) toast(errorMessage(e, "Couldn’t load more."), { tone: "error" });
    } finally {
      if (more.current === controller) setLoadingMore(false);
    }
  };

  const remove = async (s: Suppression) => {
    try {
      await deleteSuppression(s.id);
      setItems((all) => all.filter((x) => x.id !== s.id));
      toast(`${s.email} gets email again.`);
      onChanged();
    } catch (e) {
      toast(errorMessage(e, "Couldn’t remove it."), { tone: "error" });
      setVersion((v) => v + 1);
    } finally {
      setConfirming(null);
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
        <div>
          <h2 className="text-sm font-medium text-foreground">Suppressions</h2>
          <p className="text-xs text-tertiary-foreground">
            Bounces and complaints get no email at all, transactional included. Unsubscribed addresses get no marketing email.
          </p>
        </div>
        <Segmented options={SCOPES} value={scope} onChange={setScope} label="Which suppressions" />
      </div>
      <div className="flex items-center gap-2 border-b border-border px-6 py-2">
        <MagnifyingGlassIcon className="size-4 text-tertiary-foreground" />
        <Input
          variant="search"
          inputSize="sm"
          className="px-1"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Search addresses"
          aria-label="Search addresses"
        />
      </div>

      {state.loading ? (
        <p className="p-6 text-sm text-tertiary-foreground">Loading…</p>
      ) : !state.available || !available ? (
        <Unavailable error={state.error ?? undefined} />
      ) : state.error ? (
        <p className="p-6 text-sm text-destructive">{state.error}</p>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-3 p-12 text-center">
          <ShieldCheckIcon className="size-8 text-quaternary" />
          <p className="text-sm text-tertiary-foreground">{q ? "No addresses match." : "Nothing is suppressed."}</p>
        </div>
      ) : (
        <div role="table" aria-label="Suppressions" className="divide-y divide-border overflow-x-auto">
          <div role="row" className={cn(GRID, "px-6 py-2.5 text-xs font-semibold tracking-wide text-tertiary-foreground uppercase")}>
            <span>Address</span>
            <span>Reason</span>
            <span>From</span>
            <span>Since</span>
            <span />
          </div>
          {items.map((s) => (
            <div key={s.id} role="row" className={cn(GRID, "px-6 py-3 text-sm")}>
              <span className="truncate text-foreground" title={s.email}>
                {s.email}
              </span>
              <span className="truncate text-secondary-foreground">
                {SUPPRESSION_REASON_LABEL[s.reason] ?? humanize(s.reason)}
                <span className="text-tertiary-foreground"> · {s.scope === "all" ? "all email" : "marketing"}</span>
              </span>
              <span className="truncate text-secondary-foreground">{SUPPRESSION_SOURCE_LABEL[s.source] ?? humanize(s.source)}</span>
              <span className="text-xs text-tertiary-foreground tabular-nums">{fmtDate(s.createdAt)}</span>
              <span className="flex items-center justify-end gap-1">
                {confirming === s.id ? (
                  <>
                    <span className="mr-1 text-xs text-tertiary-foreground">They’ll get email again.</span>
                    <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
                      Keep
                    </Button>
                    <Button variant="destructiveInverted" size="sm" onClick={() => void remove(s)}>
                      Remove
                    </Button>
                  </>
                ) : (
                  <Button variant="ghost" size="sm" onClick={() => setConfirming(s.id)}>
                    Remove
                  </Button>
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      {next && !state.loading && (
        <div className="flex justify-end border-t border-border px-6 py-3">
          <Button variant="outline" size="sm" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </Card>
  );
}
