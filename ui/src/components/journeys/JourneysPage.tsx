"use client";

import { useCallback, useEffect, useState } from "react";
import { JourneyEditor, type Tab } from "./JourneyEditor";
import { JourneysList } from "./JourneysList";

// The screens of /journeys live in the URL (?id=, &tab=), so the static
// export needs no dynamic routes and Back works.
type View = { id: string | null; tab: Tab };

const TABS: Tab[] = ["flow", "people", "versions"];

function parse(search: string): View {
  const qs = new URLSearchParams(search);
  const tab = qs.get("tab") as Tab | null;
  return { id: qs.get("id"), tab: tab && TABS.includes(tab) ? tab : "flow" };
}

function href(v: View): string {
  if (!v.id) return window.location.pathname;
  const qs = new URLSearchParams({ id: v.id });
  if (v.tab !== "flow") qs.set("tab", v.tab);
  return `${window.location.pathname}?${qs}`;
}

export function JourneysPage() {
  const [view, setView] = useState<View | null>(null);

  useEffect(() => {
    // Read the URL after mount (the page is a static shell).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setView(parse(window.location.search));
    const onPop = () => setView(parse(window.location.search));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const go = useCallback((v: View, replace = false) => {
    if (replace) window.history.replaceState(null, "", href(v));
    else window.history.pushState(null, "", href(v));
    setView(v);
  }, []);

  if (!view) return <main className="flex-1" />;
  if (!view.id) return <JourneysList onOpen={(j) => go({ id: j.id, tab: "flow" })} />;
  return (
    <JourneyEditor
      key={view.id}
      journeyId={view.id}
      tab={view.tab}
      onTab={(tab) => go({ id: view.id, tab }, true)}
      onBack={() => go({ id: null, tab: "flow" })}
    />
  );
}
