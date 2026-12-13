"use client";

import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { errorMessage, getSettings, markDuplicate, setStatus } from "./api";
import { CloseLoopDialog, MergeDialog, RejectDialog } from "./StatusDialogs";
import { SKIP_REASON, STATUS_LABEL } from "./labels";
import { refreshFeedbackCounts } from "./useFeedbackCounts";
import type { BulkResult, FeedbackStatus, FeedbackSummary } from "./types";

type Pending = { kind: "done" | "rejected" | "duplicate"; items: FeedbackSummary[] } | null;

// skippedNote words what a bulk write left alone, for the toast.
function skippedNote(r: BulkResult): string {
  if (r.skipped.length === 0) return "";
  const why = [...new Set(r.skipped.map((s) => SKIP_REASON[s.reason] ?? s.reason))].join(", ");
  return ` ${r.skipped.length} skipped (${why}).`;
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

// useStatusFlow moves items through statuses the way the inbox and the item
// page both do: In review, Backlog and In development apply at once with an
// Undo that puts every item back where it was, silently; Done, Rejected and
// Duplicate open their dialogs first. onChanged runs after every write.
export function useStatusFlow(onChanged: () => void) {
  const toast = useToast();
  const [pending, setPending] = useState<Pending>(null);
  const [signAs, setSignAs] = useState("");

  // The Done dialog shows how replies are signed.
  useEffect(() => {
    const controller = new AbortController();
    getSettings(controller.signal)
      .then((s) => setSignAs(s.signAs))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const after = useCallback(
    (r?: BulkResult) => {
      onChanged();
      void refreshFeedbackCounts();
      return r;
    },
    [onChanged],
  );

  // undo moves each item back to its previous status, grouped by status, and
  // never tells the testers. Rejected needs the reason it was given and
  // Duplicate its original, which a list row doesn't carry, so those stay.
  const undo = useCallback(
    async (items: FeedbackSummary[]) => {
      const byStatus = new Map<FeedbackStatus, string[]>();
      for (const i of items) byStatus.set(i.status, [...(byStatus.get(i.status) ?? []), i.id]);
      let kept = 0;
      try {
        for (const [status, ids] of byStatus) {
          if (status === "duplicate" || status === "rejected") {
            kept += ids.length;
            continue;
          }
          await setStatus({ ids, status, notify: false });
        }
        toast(kept ? `Undone, except ${plural(kept, "item")} that was rejected or merged.` : "Undone.");
      } catch (e) {
        toast(errorMessage(e, "Couldn’t undo."), { tone: "error" });
      } finally {
        after();
      }
    },
    [after, toast],
  );

  const request = useCallback(
    async (items: FeedbackSummary[], status: Exclude<FeedbackStatus, "new">) => {
      if (items.length === 0) return;
      if (status === "done" || status === "rejected" || status === "duplicate") {
        setPending({ kind: status, items });
        return;
      }
      const moving = items.filter((i) => i.status !== status);
      if (moving.length === 0) return;
      try {
        const r = await setStatus({ ids: moving.map((i) => i.id), status, notify: true });
        toast(`${plural(r.updated.length, "item")} moved to ${STATUS_LABEL[status]}.${skippedNote(r)}`, {
          action: r.updated.length > 0 ? { label: "Undo", onClick: () => void undo(moving.filter((i) => r.updated.some((u) => u.id === i.id))) } : undefined,
        });
      } catch (e) {
        toast(errorMessage(e, "Couldn’t change the status."), { tone: "error" });
      } finally {
        after();
      }
    },
    [after, toast, undo],
  );

  const close = useCallback(() => setPending(null), []);

  const node = (
    <>
      <CloseLoopDialog
        items={pending?.kind === "done" ? pending.items : null}
        signAs={signAs}
        onClose={close}
        onConfirm={async (message, notify) => {
          const ids = pending!.items.map((i) => i.id);
          const r = await setStatus({ ids, status: "done", message: notify ? message : "", notify });
          setPending(null);
          toast(`${plural(r.updated.length, "item")} done${notify ? ", testers notified" : ""}.${skippedNote(r)}`);
          after(r);
        }}
      />
      <RejectDialog
        items={pending?.kind === "rejected" ? pending.items : null}
        onClose={close}
        onConfirm={async (reason, message, notify) => {
          const ids = pending!.items.map((i) => i.id);
          const r = await setStatus({ ids, status: "rejected", reason, message: notify ? message : "", notify });
          setPending(null);
          toast(`${plural(r.updated.length, "item")} rejected.${skippedNote(r)}`);
          after(r);
        }}
      />
      <MergeDialog
        items={pending?.kind === "duplicate" ? pending.items : null}
        onClose={close}
        onConfirm={async (original, notify) => {
          const ids = pending!.items.map((i) => i.id);
          const r = await markDuplicate({ ids, originalId: original.id, notify });
          setPending(null);
          toast(`Merged into ${r.root?.displayId ?? original.displayId}.${skippedNote(r)}`);
          after(r);
        }}
      />
    </>
  );

  return { request, node, busy: pending !== null };
}
