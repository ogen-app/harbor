"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// usePolled loads something now, again every intervalMs while the page is
// visible, and on demand (reload). It keeps the last good value through a
// failed refresh.
export function usePolled<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[], intervalMs = 30_000) {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  useEffect(() => {
    let controller = new AbortController();
    const run = () => {
      controller.abort();
      controller = new AbortController();
      const c = controller;
      loadRef.current(c.signal)
        .then((v) => {
          if (c.signal.aborted) return;
          setValue(v);
          setError(null);
        })
        .catch((e: unknown) => {
          if (!c.signal.aborted) setError(e instanceof Error ? e.message : "Couldn’t load.");
        });
    };
    run();
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") run();
    }, intervalMs);
    return () => {
      window.clearInterval(t);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version, intervalMs]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { value, error, reload };
}
