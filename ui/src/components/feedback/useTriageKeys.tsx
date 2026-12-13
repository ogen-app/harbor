"use client";

import { useEffect, useRef } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "./bits";

// Elements whose own keyboard handling wins over triage keys (as in
// useRowKeyboardNav).
const GUARDED =
  'input, textarea, select, [role="combobox"], [role="textbox"], [role="menu"], [role="listbox"], [role="dialog"], [role="grid"], [role="tree"]';

export type TriageKey = "x" | "a" | "s" | "r" | "n" | "m" | "t" | "c" | "l" | "?";

// useTriageKeys binds single-key triage shortcuts at the page level. J/K and
// Enter move and open rows through useRowKeyboardNav; these act on the
// selection or the active row. Keys are ignored while typing, with a modifier,
// or while a menu or dialog owns the keyboard.
export function useTriageKeys(handlers: Partial<Record<TriageKey, () => void>>, enabled = true) {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || target.closest?.(GUARDED))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector('[role="dialog"][data-state="open"], [role="menu"][data-state="open"]')) return;
      const key = (e.key === "?" ? "?" : e.key.toLowerCase()) as TriageKey;
      const fn = latest.current[key];
      if (!fn) return;
      e.preventDefault();
      fn();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}

const SHORTCUTS: [string, string][] = [
  ["J / K", "Move down / up"],
  ["Enter", "Open the item"],
  ["X", "Select or unselect"],
  ["S", "Set status (then 1–6)"],
  ["A", "Assign to me"],
  ["T", "Tag"],
  ["M", "Merge into…"],
  ["C", "Create a Linear issue"],
  ["L", "Link to a Linear issue"],
  ["R", "Reply"],
  ["N", "Internal note"],
  ["/", "Filter"],
  ["?", "These shortcuts"],
];

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>They act on the selected items, or on the highlighted row.</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
          {SHORTCUTS.map(([k, what]) => (
            <div key={k} className="contents">
              <dt className="flex gap-1">
                {k.split(" / ").map((p) => (
                  <Kbd key={p}>{p}</Kbd>
                ))}
              </dt>
              <dd className="text-secondary-foreground">{what}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
