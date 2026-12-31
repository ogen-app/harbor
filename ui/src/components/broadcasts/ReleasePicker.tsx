"use client";

import { useEffect, useState } from "react";
import { errorMessage } from "@/components/audience/api";
import { fmtDate } from "@/components/audience/labels";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { createFromRelease, listReleases } from "./api";
import type { MarketingCatalog } from "./labels";
import type { Broadcast, Release } from "./types";

// ReleasePicker starts a changelog from a published release of the website
// changelog: ogen builds a draft with a heading, the summary, the cover, a
// release item per highlight, the fixes and a "Read the release" button.
export function ReleasePicker({
  open,
  onOpenChange,
  catalog,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  catalog: MarketingCatalog;
  onCreated: (b: Broadcast) => void;
}) {
  const [releases, setReleases] = useState<Release[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const ctl = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setError(null);
    listReleases(ctl.signal)
      .then((r) => {
        if (!r.available) setError(r.error || "Ogen’s marketing service is unreachable");
        setReleases(r.items);
        setPicked((p) => p ?? r.items[0]?.number ?? null);
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setError(errorMessage(e, "Couldn’t load the releases."));
      });
    return () => ctl.abort();
  }, [open]);

  const everyone = catalog.audiences.find((a) => a.name.toLowerCase() === "everyone");

  const create = async () => {
    if (picked === null) return;
    setBusy(true);
    setError(null);
    try {
      const b = await createFromRelease(picked, everyone?.id);
      onOpenChange(false);
      onCreated(b);
    } catch (e) {
      setError(errorMessage(e, "Couldn’t start the changelog."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>New from release</DialogTitle>
          <DialogDescription>
            Starts a draft from a published release: its summary and cover, a release item per highlight, the fixes, and a link to the
            release page.
          </DialogDescription>
        </DialogHeader>
        {releases === null && !error ? (
          <Spinner className="size-4" />
        ) : releases && releases.length === 0 ? (
          <p className="text-sm text-tertiary-foreground">No published releases.</p>
        ) : (
          <ul role="listbox" aria-label="Releases" className="max-h-80 divide-y divide-border overflow-y-auto border border-border">
            {(releases ?? []).map((r) => (
              <li key={r.number}>
                <button
                  type="button"
                  role="option"
                  aria-selected={picked === r.number}
                  onClick={() => setPicked(r.number)}
                  onDoubleClick={() => void create()}
                  className={cn(
                    "grid w-full cursor-pointer grid-cols-[3.5rem_1fr_auto] items-baseline gap-3 px-3 py-2.5 text-left text-sm outline-none hover:bg-secondary/50 focus-visible:bg-secondary/50",
                    picked === r.number && "bg-secondary",
                  )}
                >
                  <span className="font-semibold tabular-nums">Ogen {r.number}</span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{r.title}</span>
                    <span className="truncate text-xs text-tertiary-foreground">
                      {r.highlights} {r.highlights === 1 ? "highlight" : "highlights"} · {r.fixes} {r.fixes === 1 ? "fix" : "fixes"}
                      {r.broadcastId ? " · has a broadcast" : ""}
                    </span>
                  </span>
                  <span className="text-xs text-tertiary-foreground tabular-nums">{fmtDate(r.date)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="defaultInverted" size="sm" onClick={() => void create()} disabled={picked === null || busy}>
            {busy ? "Starting…" : picked !== null ? `Start Ogen ${picked} changelog` : "Start changelog"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
