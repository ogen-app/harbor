"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { EMPTY_FILTER, errorMessage, listFeedback } from "./api";
import { StatusPill, TypeLabel } from "./bits";
import { useAuth } from "@/components/auth/AuthProvider";
import { DONE_LABEL, DONE_MESSAGE, MAX_MESSAGE, REJECT_MESSAGE, REJECT_REASONS, firstName, greet } from "./labels";
import type { FeedbackSummary, RejectReason } from "./types";

// The dialogs a status change can need before it's sent: Done tells the
// testers (Mark as done and notify), Rejected needs a reason, and Duplicate
// needs the original. Each keeps itself open on an error.

// testerCount counts the distinct testers of items who can still be told.
function testerCount(items: FeedbackSummary[]): number {
  return new Set(items.filter((i) => !i.tester.removed && i.tester.userId).map((i) => i.tester.userId)).size;
}

// The single item's tester's first name, for "Reject and tell Ann".
function soleTester(items: FeedbackSummary[]): string {
  const names = new Set(items.map((i) => firstName(i.tester.name, i.tester.email)));
  return names.size === 1 ? [...names][0] : "";
}

function ItemList({ items }: { items: FeedbackSummary[] }) {
  return (
    <ul className="max-h-40 divide-y divide-border overflow-y-auto rounded-[3px] border border-border">
      {items.map((i) => (
        <li key={i.id} className="flex items-center gap-3 px-3 py-2 text-sm">
          <span className="shrink-0 font-mono text-xs text-tertiary-foreground">{i.displayId}</span>
          <TypeLabel type={i.type} showLabel={false} />
          <span className="min-w-0 flex-1 truncate">{i.title}</span>
          <StatusPill status={i.status} />
        </li>
      ))}
    </ul>
  );
}

function NotifyBox({ notify, onChange }: { notify: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm text-secondary-foreground">
      <Checkbox checked={!notify} onCheckedChange={(v) => onChange(v !== true)} />
      Don’t notify
    </label>
  );
}

export function CloseLoopDialog({
  items,
  signAs,
  onClose,
  onConfirm,
}: {
  items: FeedbackSummary[] | null;
  signAs: string;
  onClose: () => void;
  onConfirm: (message: string, notify: boolean) => Promise<void>;
}) {
  const open = items !== null && items.length > 0;
  const first = items?.[0];
  const [message, setMessage] = useState("");
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { user } = useAuth();

  useEffect(() => {
    if (!items || !first) return;
    // Prefill on open from the first item's type, greeting the tester by name
    // when there's only one.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMessage(greet(DONE_MESSAGE[first.type] ?? DONE_MESSAGE.bug, soleTester(items)));
    setNotify(true);
    setError(null);
  }, [items, first]);

  if (!items || !first) return null;
  const testers = testerCount(items);
  const label = DONE_LABEL[first.type] ?? "Done";
  const signed = signAs ? signAs.replaceAll("{first_name}", firstName(user?.name ?? "", user?.email ?? "")) : "";

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(message.trim(), notify);
    } catch (e) {
      setError(errorMessage(e, "Couldn’t mark them done."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Mark as Done{notify ? " and notify" : ""}</DialogTitle>
          <DialogDescription>
            {items.length === 1 ? "This item moves to Done." : `${items.length} items move to Done.`}
          </DialogDescription>
        </DialogHeader>
        <ItemList items={items} />
        <div className={cn("space-y-1.5", !notify && "opacity-50")}>
          <label htmlFor="close-loop-message" className="text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">
            Message to the testers
          </label>
          <Textarea
            id="close-loop-message"
            rows={4}
            value={message}
            maxLength={MAX_MESSAGE}
            disabled={!notify}
            onChange={(e) => setMessage(e.target.value)}
          />
          <p className="text-xs text-tertiary-foreground">
            Testers see: <b>{label}</b> · Sent as Activity + email · Signed {signed || "by the Ogen team"}
          </p>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter className="items-center sm:justify-between">
          <NotifyBox notify={notify} onChange={setNotify} />
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button variant="defaultInverted" onClick={submit} disabled={busy}>
              {busy
                ? "Saving…"
                : notify
                  ? `Done, notify ${testers} tester${testers === 1 ? "" : "s"}`
                  : "Mark as Done"}
            </Button>
          </div>
        </DialogFooter>
        {notify && (
          <p className="-mt-2 text-xs text-tertiary-foreground">
            Testers of items merged into these hear about it too.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function RejectDialog({
  items,
  onClose,
  onConfirm,
}: {
  items: FeedbackSummary[] | null;
  onClose: () => void;
  onConfirm: (reason: RejectReason, message: string, notify: boolean) => Promise<void>;
}) {
  const open = items !== null && items.length > 0;
  const [reason, setReason] = useState<RejectReason | null>(null);
  const [message, setMessage] = useState("");
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    // Reset on open: no reason picked yet.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReason(null);
    setMessage("");
    setNotify(true);
    setError(null);
  }, [open]);

  if (!items || items.length === 0) return null;
  const name = soleTester(items);

  const pick = (r: RejectReason) => {
    setReason(r);
    setMessage(greet(REJECT_MESSAGE[r], name));
  };

  const submit = async () => {
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason, message.trim(), notify);
    } catch (e) {
      setError(errorMessage(e, "Couldn’t reject them."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Reject {items.length === 1 ? items[0].displayId : `${items.length} items`}</DialogTitle>
          <DialogDescription>Pick the reason the tester will see.</DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label="Reason" className="grid grid-cols-2 gap-2">
          {REJECT_REASONS.map((r) => {
            const on = r.key === reason;
            return (
              <button
                key={r.key}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => pick(r.key)}
                className={cn(
                  "cursor-pointer rounded-[3px] border px-3 py-2.5 text-left transition-colors",
                  on ? "border-foreground bg-secondary" : "border-border hover:border-quaternary",
                )}
              >
                <span className="block text-sm font-medium">{r.label}</span>
                <span className="block text-xs text-tertiary-foreground">{r.tester}</span>
              </button>
            );
          })}
        </div>
        <div className={cn("space-y-1.5", (!notify || !reason) && "opacity-50")}>
          <label htmlFor="reject-message" className="text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">
            Message
          </label>
          <Textarea
            id="reject-message"
            rows={4}
            value={message}
            maxLength={MAX_MESSAGE}
            disabled={!notify || !reason}
            onChange={(e) => setMessage(e.target.value)}
          />
          <p className="text-xs text-tertiary-foreground">Tester sees: Not planned, with the reason and your message.</p>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter className="items-center sm:justify-between">
          <NotifyBox notify={notify} onChange={setNotify} />
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button variant="destructiveInverted" onClick={submit} disabled={busy || !reason}>
              {busy ? "Saving…" : notify ? `Reject and tell ${name || "the testers"}` : "Reject"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// MergeDialog picks the original the items are duplicates of, by search.
export function MergeDialog({
  items,
  onClose,
  onConfirm,
}: {
  items: FeedbackSummary[] | null;
  onClose: () => void;
  onConfirm: (original: FeedbackSummary, notify: boolean) => Promise<void>;
}) {
  const open = items !== null && items.length > 0;
  const [q, setQ] = useState("");
  const [results, setResults] = useState<FeedbackSummary[]>([]);
  const [picked, setPicked] = useState<FeedbackSummary | null>(null);
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    // Reset on open.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setQ("");
    setResults([]);
    setPicked(null);
    setNotify(true);
    setError(null);
  }, [open]);

  useEffect(() => {
    const text = q.trim();
    if (!open || !text) return;
    const controller = new AbortController();
    const t = window.setTimeout(() => {
      listFeedback({ ...EMPTY_FILTER, q: text }, { statuses: [], sort: "updated_desc", pageSize: 8 }, controller.signal)
        .then((r) => setResults(r.items ?? []))
        .catch(() => {});
    }, 200);
    return () => {
      window.clearTimeout(t);
      controller.abort();
    };
  }, [q, open]);

  if (!items || items.length === 0) return null;
  const selected = new Set(items.map((i) => i.id));
  const shown = q.trim() ? results.filter((r) => !selected.has(r.id)) : [];

  const submit = async () => {
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(picked, notify);
    } catch (e) {
      setError(errorMessage(e, "Couldn’t merge them."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            Merge {items.length === 1 ? items[0].displayId : `${items.length} items`} into…
          </DialogTitle>
          <DialogDescription>
            They become duplicates of the original, and their testers follow it from then on.
          </DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPicked(null);
          }}
          placeholder="Search the original by text, user or FB id"
        />
        <ul role="listbox" aria-label="Originals" className="max-h-56 divide-y divide-border overflow-y-auto">
          {shown.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                role="option"
                aria-selected={picked?.id === r.id}
                onClick={() => setPicked(r)}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-3 px-3 py-2 text-left text-sm hover:bg-secondary/60",
                  picked?.id === r.id && "bg-secondary",
                )}
              >
                <span className="shrink-0 font-mono text-xs text-tertiary-foreground">{r.displayId}</span>
                <span className="min-w-0 flex-1 truncate">{r.title}</span>
                <StatusPill status={r.status} />
              </button>
            </li>
          ))}
          {q.trim() && shown.length === 0 && (
            <li className="px-3 py-2 text-sm text-tertiary-foreground">No matching items.</li>
          )}
        </ul>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter className="items-center sm:justify-between">
          <NotifyBox notify={notify} onChange={setNotify} />
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button variant="defaultInverted" onClick={submit} disabled={busy || !picked}>
              {busy ? "Merging…" : picked ? `Merge into ${picked.displayId}` : "Merge"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
