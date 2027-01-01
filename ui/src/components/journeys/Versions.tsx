"use client";

import { useEffect, useState } from "react";
import { errorMessage } from "@/components/audience/api";
import { Card, Unavailable } from "@/components/feedback/bits";
import { listVersions } from "./api";
import { stepChanges } from "./diff";
import { fmtDateTime, stepTitle } from "./labels";
import type { EmailTemplate, Journey, JourneyVersion } from "./types";

// Versions lists every saved version, newest first, with what each changed.
export function Versions({ journey, templates }: { journey: Journey; templates: Map<string, EmailTemplate> }) {
  const [items, setItems] = useState<JourneyVersion[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    listVersions(journey.id, ctl.signal)
      .then((r) => {
        setAvailable(r.available);
        setError(r.available ? null : (r.error ?? null));
        setItems(r.items);
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setError(errorMessage(e, "Couldn’t load the versions."));
      });
    return () => ctl.abort();
  }, [journey.id, journey.currentVersion]);

  const name = (s: JourneyVersion["steps"][number]) => stepTitle(s, templates);

  return (
    <Card>
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-sm font-medium">Versions</h2>
      </div>
      {!available ? (
        <Unavailable error={error ?? undefined} />
      ) : error ? (
        <p className="p-6 text-sm text-destructive">{error}</p>
      ) : !items ? (
        <div className="h-24 animate-pulse bg-secondary/40" />
      ) : items.length === 0 ? (
        <p className="p-6 text-sm text-tertiary-foreground">No version saved yet. Add an email in Flow and save it.</p>
      ) : (
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-left text-[11px] font-semibold tracking-wide text-tertiary-foreground uppercase">
              <th className="w-28 px-5 py-2.5 font-semibold">Version</th>
              <th className="w-48 px-3 py-2.5 font-semibold">Saved by</th>
              <th className="w-40 px-3 py-2.5 font-semibold">When</th>
              <th className="py-2.5 pr-5 pl-3 font-semibold">Steps changed</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border border-t border-border">
            {items.map((v, i) => (
              <tr key={v.version} className="align-top">
                <td className="px-5 py-3 font-semibold tabular-nums">
                  {v.version}
                  {v.version === journey.currentVersion && (
                    <span className="ml-2 rounded-full bg-emerald-500/15 px-1.5 text-[10px] leading-4 font-semibold text-emerald-800 uppercase">Current</span>
                  )}
                </td>
                <td className="px-3 py-3 text-secondary-foreground">{v.createdBy || "—"}</td>
                <td className="px-3 py-3 text-secondary-foreground tabular-nums">{fmtDateTime(v.createdAt)}</td>
                <td className="py-3 pr-5 pl-3">
                  <ul className="flex flex-col gap-0.5">
                    {stepChanges(items[i + 1]?.steps ?? null, v.steps, name).map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
