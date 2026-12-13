"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { FeedbackSummary } from "../types";
import * as lin from "./api";
import { StatePill } from "./StatePill";
import type { SearchResult } from "./types";

const SCOPES = [
  { key: "open", label: "Open issues" },
  { key: "feedback", label: "Feedback projects" },
  { key: "all", label: "All projects" },
];

// A pasted key (CON-123) or Linear URL resolves directly.
const REF = /^(?:https?:\/\/linear\.app\/\S+|[A-Za-z][A-Za-z0-9]{0,9}-\d+)$/;

// LinkIssueDrawer links feedback to an issue that already exists: search
// Linear, or paste its key or URL.
export function LinkIssueDrawer({
  items,
  onClose,
  onLinked,
}: {
  items: FeedbackSummary[] | null;
  onClose: () => void;
  onLinked: () => void;
}) {
  const open = items !== null && items.length > 0;
  const toast = useToast();
  const [q, setQ] = useState("");
  const [scope, setScope] = useState("open");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [connected, setConnected] = useState(true);
  const [busy, setBusy] = useState("");

  // Reset once per selection; a parent re-render with the same items keeps
  // the search.
  const selection = items?.map((i) => i.id).join(",") ?? "";
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setQ("");
    setResults([]);
  }, [open, selection]);

  useEffect(() => {
    const text = q.trim();
    if (!open || !text || REF.test(text)) return;
    const controller = new AbortController();
    const t = window.setTimeout(() => {
      lin
        .search(text, scope, controller.signal)
        .then((r) => {
          setConnected(r.connected);
          setResults(r.items);
        })
        .catch(() => {});
    }, 250);
    return () => {
      window.clearTimeout(t);
      controller.abort();
    };
  }, [q, scope, open]);

  if (!items) return null;
  const pasted = REF.test(q.trim()) ? q.trim() : "";

  const doLink = async (ref: string) => {
    setBusy(ref);
    try {
      const issue = await lin.link(
        items.map((i) => i.id),
        ref,
      );
      toast(`Linked to ${issue.identifier}.`);
      onLinked();
      onClose();
    } catch (e) {
      toast(lin.linearError(e, "Couldn’t link."), { tone: "error" });
    } finally {
      setBusy("");
    }
  };

  return (
    <Drawer open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Link to a Linear issue</DrawerTitle>
          <DrawerDescription>
            {items.length === 1 ? items[0].displayId : `${items.length} items`} join the issue’s feedback, and its card in Linear
            counts them.
          </DrawerDescription>
        </DrawerHeader>
        <DrawerBody className="space-y-3">
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Linear, or paste a key or URL" />
          <div className="flex gap-1.5">
            {SCOPES.map((s) => (
              <button
                key={s.key}
                type="button"
                aria-pressed={scope === s.key}
                onClick={() => setScope(s.key)}
                className={cn(
                  "cursor-pointer rounded-full border px-2.5 py-0.5 text-xs",
                  scope === s.key ? "border-foreground bg-secondary font-medium" : "border-border text-tertiary-foreground",
                )}
              >
                {s.label}
              </button>
            ))}
          </div>
          {!connected && <p className="text-sm text-destructive">Linear isn’t connected. Connect it in Feedback settings.</p>}
          {pasted ? (
            <div className="flex items-center justify-between rounded-[3px] border border-border px-3 py-2 text-sm">
              <span className="truncate font-mono">{pasted}</span>
              <Button variant="defaultInverted" size="sm" disabled={!!busy} onClick={() => void doLink(pasted)}>
                {busy ? "Linking…" : "Link"}
              </Button>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {results.map((r) => (
                <li key={r.issue.issueId} className="flex items-center gap-3 py-2 text-sm">
                  <span className="shrink-0 font-mono text-xs text-tertiary-foreground">{r.issue.identifier}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{r.issue.title}</span>
                    <span className="block truncate text-xs text-tertiary-foreground">
                      {r.issue.projectName || "No project"}
                      {r.linkedItems > 0 && ` · ${r.linkedItems} feedback linked`}
                    </span>
                  </span>
                  <StatePill type={r.issue.stateType} name={r.issue.stateName} />
                  <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void doLink(r.issue.issueId)}>
                    {busy === r.issue.issueId ? "Linking…" : "Link"}
                  </Button>
                </li>
              ))}
              {q.trim() && results.length === 0 && <li className="py-2 text-sm text-tertiary-foreground">No issues match.</li>}
            </ul>
          )}
        </DrawerBody>
      </DrawerContent>
    </Drawer>
  );
}
