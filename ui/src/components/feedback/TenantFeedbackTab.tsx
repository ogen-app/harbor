"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { TrayIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { EMPTY_FILTER, errorMessage, listFeedback } from "./api";
import { Card, CardTitle, Unavailable } from "./bits";
import { FeedbackHeaderRow, FeedbackRows, SkeletonRows } from "./FeedbackTable";
import { rememberNav } from "./nav";
import type { FeedbackSummary } from "./types";

// TenantFeedbackTab is the tenant page's Feedback tab: everything this
// workspace sent, newest first, without bulk actions.
export function TenantFeedbackTab({ tenantId }: { tenantId: string }) {
  const router = useRouter();
  const [state, setState] = useState<{ loading: boolean; available: boolean; error: string | null; items: FeedbackSummary[]; next: string }>({
    loading: true,
    available: true,
    error: null,
    items: [],
    next: "",
  });
  const [more, setMore] = useState(false);
  const filter = { ...EMPTY_FILTER, tenant: tenantId };

  useEffect(() => {
    const controller = new AbortController();
    listFeedback({ ...EMPTY_FILTER, tenant: tenantId }, { statuses: [], sort: "received_desc", pageSize: 25 }, controller.signal)
      .then((r) =>
        setState({ loading: false, available: r.available, error: r.error ?? null, items: r.items ?? [], next: r.nextPageToken ?? "" }),
      )
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          setState((s) => ({ ...s, loading: false, error: errorMessage(e, "Couldn’t load the feedback.") }));
      });
    return () => controller.abort();
  }, [tenantId]);

  const loadMore = async () => {
    setMore(true);
    try {
      const r = await listFeedback(filter, { statuses: [], sort: "received_desc", pageSize: 25, pageToken: state.next });
      setState((s) => ({ ...s, items: [...s.items, ...(r.items ?? [])], next: r.nextPageToken ?? "" }));
    } finally {
      setMore(false);
    }
  };

  const open = (it: FeedbackSummary) => {
    rememberNav(state.items.map((i) => i.displayId));
    router.push(`/feedback/${encodeURIComponent(it.displayId)}`);
  };

  return (
    <Card>
      <CardTitle
        right={
          <Link href={`/feedback?tab=all&tenant=${encodeURIComponent(tenantId)}`} className="text-xs font-medium hover:underline">
            Open in the inbox →
          </Link>
        }
      >
        Feedback from this workspace
      </CardTitle>
      {state.loading ? (
        <SkeletonRows selectable={false} />
      ) : !state.available ? (
        <Unavailable error={state.error ?? undefined} />
      ) : state.error ? (
        <p className="p-6 text-sm text-destructive">{state.error}</p>
      ) : state.items.length === 0 ? (
        <div className="flex flex-col items-center gap-3 p-12 text-center">
          <TrayIcon className="size-8 text-quaternary" />
          <p className="text-sm text-tertiary-foreground">This workspace hasn’t sent any feedback.</p>
        </div>
      ) : (
        <div className="divide-y divide-border">
          <FeedbackHeaderRow selectable={false} />
          <FeedbackRows items={state.items} selectable={false} onOpen={open} />
          {state.next && (
            <div className="flex justify-end px-6 py-3">
              <Button variant="outline" size="sm" onClick={loadMore} disabled={more}>
                {more ? "Loading…" : "Load more"}
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
