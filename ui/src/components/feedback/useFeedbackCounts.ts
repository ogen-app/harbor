"use client";

import { useEffect, useSyncExternalStore } from "react";
import { EMPTY_FILTER, countFeedback } from "./api";

// A shared store for the unfiltered status counts, so the sidebar badge and
// the inbox read one value: the inbox refreshes it after its own writes and
// the badge follows without a fetch of its own. Polled every 60 s while
// anything shows it, and revalidated when the window regains focus.

export interface FeedbackCountsState {
  available: boolean;
  counts: Record<string, number>;
  total: number;
}

let state: FeedbackCountsState = { available: false, counts: {}, total: 0 };
let inflight: Promise<void> | null = null;
let lastLoad = 0;
const listeners = new Set<() => void>();

function emit(next: FeedbackCountsState) {
  state = next;
  listeners.forEach((l) => l());
}

const getSnapshot = () => state;

// refreshFeedbackCounts refetches the counts; concurrent callers share one
// request. A failure keeps the last value.
export function refreshFeedbackCounts(): Promise<void> {
  if (inflight) return inflight;
  lastLoad = Date.now();
  inflight = countFeedback(EMPTY_FILTER)
    .then((r) => emit({ available: r.available, counts: r.counts ?? {}, total: r.total ?? 0 }))
    .catch(() => {})
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

const POLL_MS = 60_000;
const REVALIDATE_MS = 30_000;
let timer: number | null = null;

function onFocus() {
  if (Date.now() - lastLoad >= REVALIDATE_MS) void refreshFeedbackCounts();
}

// The poll and the focus listener run while at least one component reads the
// store, and stop with the last one.
function subscribe(l: () => void) {
  listeners.add(l);
  if (listeners.size === 1) {
    timer = window.setInterval(() => void refreshFeedbackCounts(), POLL_MS);
    window.addEventListener("focus", onFocus);
  }
  return () => {
    listeners.delete(l);
    if (listeners.size === 0) {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      window.removeEventListener("focus", onFocus);
    }
  };
}

export function useFeedbackCounts(): FeedbackCountsState {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useEffect(() => {
    if (Date.now() - lastLoad >= REVALIDATE_MS) void refreshFeedbackCounts();
  }, []);
  return snap;
}
