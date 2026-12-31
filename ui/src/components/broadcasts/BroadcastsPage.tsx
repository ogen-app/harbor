"use client";

import { useCallback, useEffect, useState } from "react";
import { BroadcastsList } from "./BroadcastsList";
import { Composer } from "./Composer";
import { blockSettings } from "./editor/settings";
import { useMarketingCatalog } from "./labels";
import { Report } from "./Report";
import { Review } from "./Review";
import type { Broadcast } from "./types";

// The screens of /broadcasts. Each lives in the URL as a query parameter
// (?edit=, ?review=, ?report=), so the static export needs no dynamic routes
// and Back works.
type View = { kind: "list" } | { kind: "edit"; id: string; block?: string } | { kind: "review"; id: string } | { kind: "report"; id: string };

function parse(search: string): View {
  const qs = new URLSearchParams(search);
  for (const kind of ["edit", "review", "report"] as const) {
    const id = qs.get(kind);
    if (id) return kind === "edit" ? { kind, id, block: qs.get("block") ?? undefined } : { kind, id };
  }
  return { kind: "list" };
}

function href(v: View): string {
  const path = window.location.pathname;
  if (v.kind === "list") return path;
  const qs = new URLSearchParams({ [v.kind]: v.id });
  if (v.kind === "edit" && v.block) qs.set("block", v.block);
  return `${path}?${qs}`;
}

// openFor is where a broadcast opens from the list: drafts and scheduled ones
// in the composer, started ones in their report.
function openFor(b: Broadcast): View {
  return b.status === "draft" || b.status === "scheduled" ? { kind: "edit", id: b.id } : { kind: "report", id: b.id };
}

export function BroadcastsPage() {
  const catalog = useMarketingCatalog();
  const [view, setView] = useState<View | null>(null);

  useEffect(() => {
    // Read the URL after mount (the page is a static shell).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setView(parse(window.location.search));
    const onPop = () => setView(parse(window.location.search));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const go = useCallback((v: View) => {
    blockSettings.close();
    window.history.pushState(null, "", href(v));
    setView(v);
    window.scrollTo(0, 0);
  }, []);

  // A block named in the URL (from "Fix in editor") opens its settings once
  // the editor has drawn it.
  useEffect(() => {
    if (view?.kind !== "edit" || !view.block) return;
    const id = view.block;
    const t = setTimeout(() => {
      document.querySelector(`.bn-block-outer[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "center" });
      blockSettings.open(id);
    }, 400);
    return () => clearTimeout(t);
  }, [view]);

  if (!view) return <main className="flex-1" />;
  const toList = () => go({ kind: "list" });
  switch (view.kind) {
    case "list":
      return <BroadcastsList catalog={catalog} onOpen={(b) => go(openFor(b))} />;
    case "edit":
      return <Composer key={view.id} broadcastId={view.id} catalog={catalog} onBack={toList} onReview={(b) => go({ kind: "review", id: b.id })} />;
    case "review":
      return (
        <Review
          key={view.id}
          broadcastId={view.id}
          catalog={catalog}
          onBack={toList}
          onEdit={(block) => go({ kind: "edit", id: view.id, block })}
          onReport={() => go({ kind: "report", id: view.id })}
        />
      );
    case "report":
      return <Report key={view.id} broadcastId={view.id} catalog={catalog} onBack={toList} onOpen={(b) => go(openFor(b))} />;
  }
}
