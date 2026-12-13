"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

// Toasts are the transient bottom-right notices pages used to draw on their
// own. One provider in the main layout owns them, so a toast outlives the
// component that raised it (a dialog that closes, a page that navigates) and
// can carry an action such as Undo.

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  tone?: "default" | "error";
  action?: ToastAction;
  // How long it stays, in ms. Errors and toasts with an action stay longer.
  duration?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
  message: string;
}

type Show = (message: string, opts?: ToastOptions) => void;

const ToastContext = createContext<Show | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(0);

  const dismiss = useCallback((id: number) => {
    setItems((all) => all.filter((t) => t.id !== id));
  }, []);

  const show = useCallback<Show>((message, opts = {}) => {
    const id = ++nextId.current;
    // The newest replaces older ones beyond three, so a burst never stacks up.
    setItems((all) => [...all.slice(-2), { id, message, ...opts }]);
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="pointer-events-none fixed right-6 bottom-6 z-[300] flex w-max max-w-sm flex-col items-end gap-2">
        {items.map((t) => (
          <Toast key={t.id} item={t} onDone={() => dismiss(t.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function Toast({ item, onDone }: { item: ToastItem; onDone: () => void }) {
  const error = item.tone === "error";
  const duration = item.duration ?? (error || item.action ? 6000 : 3000);
  // The latest onDone, so a re-render of the stack doesn't restart the timer.
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEffect(() => {
    const t = window.setTimeout(() => done.current(), duration);
    return () => window.clearTimeout(t);
  }, [duration]);
  return (
    <div
      role={error ? "alert" : "status"}
      className={cn(
        "pointer-events-auto flex items-center gap-3 rounded-md border bg-primary px-4 py-2 text-sm shadow-xl",
        error ? "border-destructive/40 text-destructive" : "border-border text-foreground",
      )}
    >
      <span className="min-w-0">{item.message}</span>
      {item.action && (
        <button
          type="button"
          onClick={() => {
            item.action?.onClick();
            onDone();
          }}
          className="shrink-0 cursor-pointer font-semibold text-foreground underline underline-offset-2 hover:no-underline"
        >
          {item.action.label}
        </button>
      )}
      <button
        type="button"
        onClick={onDone}
        className="shrink-0 cursor-pointer text-tertiary-foreground hover:text-foreground"
        aria-label="Dismiss"
      >
        ✕
      </button>
    </div>
  );
}

// useToast returns the function that raises a toast. Outside a provider it
// does nothing, so a component stays usable in isolation.
export function useToast(): Show {
  return useContext(ToastContext) ?? noop;
}

function noop() {}
