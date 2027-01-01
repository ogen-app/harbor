"use client";

import { useEffect, useState } from "react";
import { FlowArrowIcon } from "@phosphor-icons/react";
import { errorMessage } from "@/components/audience/api";
import { fmtCount, topicKey } from "@/components/audience/labels";
import { Card, Kbd, Unavailable } from "@/components/feedback/bits";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useRowKeyboardNav } from "@/lib/useRowKeyboardNav";
import { cn } from "@/lib/utils";
import { createJourney, listJourneys } from "./api";
import { fmtPct, StatusPill, triggerLabel } from "./labels";
import type { Journey } from "./types";

const GRID = { gridTemplateColumns: "minmax(16rem,2.4fr) minmax(11rem,1.4fr) 5rem 6rem 5.5rem 5.5rem 7rem" };

// JourneysList is /journeys: every journey with its totals.
export function JourneysList({ onOpen }: { onOpen: (j: Journey) => void }) {
  const [items, setItems] = useState<Journey[]>([]);
  const [loading, setLoading] = useState(true);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const ctl = new AbortController();
    listJourneys(ctl.signal)
      .then((r) => {
        setAvailable(r.available);
        setError(r.available ? null : (r.error ?? null));
        setItems(r.items);
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setError(errorMessage(e, "Couldn’t load the journeys."));
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
    return () => ctl.abort();
  }, []);

  const { activeIndex, containerRef } = useRowKeyboardNav({
    count: creating ? 0 : items.length,
    onOpen: (i) => items[i] && onOpen(items[i]),
  });

  const live = items.filter((j) => j.status === "live" || j.status === "paused").length;
  const drafts = items.filter((j) => j.status === "draft").length;

  return (
    <main className="flex flex-1 flex-col overflow-auto">
      <header className="flex h-20 shrink-0 items-center justify-between border-b border-border px-6">
        <div className="flex flex-col">
          <span className="text-xs text-tertiary-foreground">Marketing</span>
          <h1 className="font-display text-2xl leading-tight font-medium">Journeys</h1>
        </div>
        <Button variant="defaultInverted" size="sm" onClick={() => setCreating(true)} disabled={!available}>
          New journey
        </Button>
      </header>

      <div className="p-6">
        <Card>
          <div className="flex items-center justify-between border-b border-border px-5 py-3">
            <h2 className="text-sm font-medium">All journeys</h2>
            {!loading && available && (
              <span className="text-[12px] text-tertiary-foreground tabular-nums">
                {fmtCount(live)} live · {fmtCount(drafts)} {drafts === 1 ? "draft" : "drafts"}
              </span>
            )}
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
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-3 p-12 text-center">
              <FlowArrowIcon className="size-8 text-quaternary" />
              <p className="text-sm text-tertiary-foreground">No journeys yet.</p>
            </div>
          ) : (
            <div ref={containerRef} role="table" aria-label="Journeys" className="divide-y divide-border overflow-x-auto">
              <div role="row" style={GRID} className="grid items-center gap-3 px-5 py-2.5">
                {["Journey", "Starts when", "Emails", "In it now", "Opened", "Clicked", "Status"].map((h, i) => (
                  <span key={h} className={cn("truncate text-xs font-semibold tracking-wide text-tertiary-foreground uppercase", i >= 2 && i <= 5 && "text-right")}>
                    {h}
                  </span>
                ))}
              </div>
              {items.map((j, i) => {
                const started = j.stats.sent > 0 || j.stats.waiting > 0;
                const dash = <span className="font-normal text-tertiary-foreground">—</span>;
                return (
                  <div
                    key={j.id}
                    role="row"
                    tabIndex={-1}
                    data-row-index={i}
                    onClick={() => onOpen(j)}
                    style={GRID}
                    className={cn(
                      "grid cursor-pointer items-center gap-3 px-5 py-3 text-sm transition-colors hover:bg-secondary/40",
                      i === activeIndex && "inset-ring-2 inset-ring-ring/50",
                    )}
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{j.name}</span>
                      <span className="truncate text-xs text-tertiary-foreground">{j.description || j.key}</span>
                    </span>
                    <span className="truncate text-secondary-foreground">{triggerLabel(j.trigger)}</span>
                    <span className="text-right font-semibold tabular-nums">{j.steps.length}</span>
                    <span className="text-right font-semibold tabular-nums">{started ? fmtCount(j.stats.waiting) : dash}</span>
                    <span className="text-right font-semibold tabular-nums">{j.stats.sent ? fmtPct(j.stats.opened, j.stats.sent) : dash}</span>
                    <span className="text-right font-semibold tabular-nums">{j.stats.sent ? fmtPct(j.stats.clicked, j.stats.sent) : dash}</span>
                    <span>
                      <StatusPill status={j.status} />
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          {!loading && available && items.length > 0 && (
            <div className="flex items-center justify-end gap-3 border-t border-border px-5 py-3 text-xs text-tertiary-foreground">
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

      <NewJourneyDialog open={creating} onOpenChange={setCreating} onCreated={onOpen} />
    </main>
  );
}

// NewJourneyDialog makes a draft journey. Its steps are added in the editor,
// and it goes live from there.
function NewJourneyDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (j: Journey) => void }) {
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setName("");
    setKey("");
    setKeyEdited(false);
    setDescription("");
    setError(null);
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const j = await createJourney({ key: key.trim(), name: name.trim(), description: description.trim(), trigger: "workspace_created" });
      onOpenChange(false);
      reset();
      onCreated(j);
    } catch (e) {
      setError(errorMessage(e, "Couldn’t create the journey."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>New journey</DialogTitle>
          <DialogDescription>It starts as a draft. Add its emails, save a version, then make it live.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="nj-name">Name</Label>
            <Input
              id="nj-name"
              inputSize="sm"
              value={name}
              autoFocus
              placeholder="Win back"
              onChange={(e) => {
                setName(e.target.value);
                if (!keyEdited) setKey(topicKey(e.target.value));
              }}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="nj-key">Key</Label>
            <Input
              id="nj-key"
              inputSize="sm"
              value={key}
              placeholder="win_back"
              onChange={(e) => {
                setKey(e.target.value);
                setKeyEdited(true);
              }}
            />
            <p className="text-[12px] leading-4 text-tertiary-foreground">Lowercase letters, digits and underscores. It can’t change later.</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="nj-desc">Description</Label>
            <Textarea id="nj-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Two nudges for workspaces that went quiet" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>Starts when</Label>
            <p className="text-[13px]">{triggerLabel("workspace_created")}</p>
            <p className="text-[12px] leading-4 text-tertiary-foreground">The only trigger for now.</p>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="defaultInverted" size="sm" disabled={busy || !name.trim() || !key.trim()}>
              {busy ? "Creating…" : "Create draft"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
