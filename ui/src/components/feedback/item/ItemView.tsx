"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeftIcon, ArrowRightIcon, ArrowsMergeIcon, CopyIcon, DotsThreeIcon, LinkIcon, PlusIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Loader } from "@/components/ui/loader";
import { useToast } from "@/components/ui/toast";
import { HttpError } from "@/components/pnl/format";
import { useAuth } from "@/components/auth/AuthProvider";
import { assign, errorMessage, getFeedback, getSettings } from "../api";
import { Card, CardTitle, Initials, Kbd, StatusPill, Unavailable } from "../bits";
import { SOURCE_LABEL, TYPE_LABEL, dateTime } from "../labels";
import { AssignMenu, MenuButton, StatusMenu } from "../Menus";
import { nextAfter } from "../nav";
import { adminName, useAdmins } from "../useLookups";
import { ShortcutsDialog, useTriageKeys } from "../useTriageKeys";
import { useStatusFlow } from "../useStatusFlow";
import { Composer, type ComposerHandle, type ComposerMode } from "./Composer";
import { Conversation } from "./Conversation";
import { MessageCard } from "./MessageCard";
import { ContextCard, FromCard, TagsCard } from "./SideCards";
import type { FeedbackDetail, FeedbackStatus } from "../types";
import { SettingsDrawer } from "../SettingsDrawer";
import * as lin from "../linear/api";
import { CreateIssueDrawer } from "../linear/CreateIssueDrawer";
import { LinearCard, SuggestionBanner, summariesFor } from "../linear/LinearCard";
import { LinkIssueDrawer } from "../linear/LinkIssueDrawer";
import type { LinearCardData } from "../linear/types";
import { usePolled } from "../linear/usePolled";

// refFromLocation reads the item reference (FB-1042 or an id) from the URL;
// the page is one static shell for every item (see feedback/[ref]/page.tsx).
function refFromLocation(): string {
  const parts = window.location.pathname.split("/").filter(Boolean);
  return decodeURIComponent(parts[parts.length - 1] ?? "");
}

type Load =
  | { state: "loading" }
  | { state: "ready"; detail: FeedbackDetail }
  | { state: "missing" }
  | { state: "unavailable"; error: string }
  | { state: "error"; error: string };

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex flex-1 flex-col overflow-auto">
      <header className="flex h-20 shrink-0 items-center gap-4 border-b border-border px-6">
        <Button asChild variant="ghost" size="smIcon" aria-label="Back to feedback">
          <Link href="/feedback">
            <ArrowLeftIcon className="size-4" />
          </Link>
        </Button>
        <h1 className="font-display text-2xl font-medium">Feedback</h1>
      </header>
      <div className="p-6">{children}</div>
    </main>
  );
}

// ItemView is one feedback item: header pickers, what the tester sent, the
// conversation with internal notes and the composer, and who sent it and
// from where.
export function ItemView() {
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const { user } = useAuth();
  const admins = useAdmins();
  const [ref, setRef] = useState("");
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [version, setVersion] = useState(0);
  const [signAs, setSignAs] = useState("");
  const [statusOpen, setStatusOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [next, setNext] = useState("");
  const [openWith, setOpenWith] = useState<ComposerMode | null>(null);
  const composer = useRef<ComposerHandle>(null);

  // Read the ref from the URL after mount, and again when Next or a
  // duplicate's link moves to another item without remounting the page.
  useEffect(() => {
    const r = refFromLocation();
    // Client-only URL read (the page is one static shell).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRef(r);
    setNext(nextAfter(r));
    setLoad({ state: "loading" });
    const compose = new URLSearchParams(window.location.search).get("compose");
    setOpenWith(compose === "reply" || compose === "note" ? compose : null);
  }, [pathname]);

  useEffect(() => {
    const controller = new AbortController();
    getSettings(controller.signal)
      .then((s) => setSignAs(s.signAs))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!ref || ref === "_") return;
    const controller = new AbortController();
    getFeedback(ref, controller.signal)
      .then((detail) => setLoad({ state: "ready", detail }))
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        if (e instanceof HttpError && e.status === 404) setLoad({ state: "missing" });
        else if (e instanceof HttpError && e.status === 503) setLoad({ state: "unavailable", error: "" });
        else setLoad({ state: "error", error: errorMessage(e, "Couldn’t load the item.") });
      });
    return () => controller.abort();
  }, [ref, version]);

  // Another admin may have changed it: refetch when the tab regains focus.
  useEffect(() => {
    const onFocus = () => setVersion((v) => v + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  const detail = load.state === "ready" ? load.detail : null;
  const item = detail?.feedback.summary;
  const itemId = item?.id ?? "";
  // The Linear card, polled every 30 s while the page is visible.
  const linearCard = usePolled<LinearCardData | null>(
    (signal) => (itemId ? lin.card(itemId, signal) : Promise.resolve(null)),
    [itemId],
  );
  const reloadCard = linearCard.reload;
  const reload = useCallback(() => {
    setVersion((v) => v + 1);
    reloadCard();
  }, [reloadCard]);
  const flow = useStatusFlow(reload);
  const [linearDrawer, setLinearDrawer] = useState<"create" | "link" | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // decide opens the status flow for an issue's items: this one, or all of
  // them when the issue's decision covers several.
  const decide = useCallback(
    async (issueKey: string, ids: string[], status: Exclude<FeedbackStatus, "new">) => {
      if (!item) return;
      const items = ids.length === 1 && ids[0] === item.id ? [item] : await summariesFor(issueKey, ids).catch(() => [item]);
      void flow.request(items, status);
    },
    [item, flow],
  );

  const doAssign = async (email: string) => {
    if (!item) return;
    try {
      await assign([item.id], email);
      toast(email ? `Assigned to ${adminName(admins, email)}.` : "Unassigned.");
    } catch (e) {
      toast(errorMessage(e, "Couldn’t assign."), { tone: "error" });
    } finally {
      reload();
    }
  };

  const copyLink = async () => {
    if (!item) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/feedback/${item.displayId}`);
      toast("Link copied.");
    } catch {
      toast("Couldn’t copy the link.", { tone: "error" });
    }
  };

  useTriageKeys(
    {
      s: () => setStatusOpen(true),
      a: () => user?.email && void doAssign(user.email),
      t: () => setTagOpen(true),
      m: () => item && void flow.request([item], "duplicate"),
      r: () => composer.current?.focus("reply"),
      n: () => composer.current?.focus("note"),
      c: () => setLinearDrawer("create"),
      l: () => setLinearDrawer("link"),
      "?": () => setShortcutsOpen(true),
    },
    !!item,
  );

  if (load.state === "loading" || !ref) {
    return (
      <Shell>
        <div className="flex items-center gap-2 text-sm text-tertiary-foreground">
          <Loader className="size-4" />
          Loading…
        </div>
      </Shell>
    );
  }
  if (load.state === "missing") {
    return (
      <Shell>
        <p className="text-sm text-tertiary-foreground">There’s no feedback item {ref}.</p>
      </Shell>
    );
  }
  if (load.state === "unavailable") {
    return (
      <Shell>
        <Card>
          <Unavailable />
        </Card>
      </Shell>
    );
  }
  if (load.state === "error" || !detail || !item) {
    return (
      <Shell>
        <p className="text-sm text-destructive">{load.state === "error" ? load.error : "Couldn’t load the item."}</p>
      </Shell>
    );
  }

  const tester = item.tester.name || item.tester.email || "a removed user";

  return (
    <main className="flex flex-1 flex-col overflow-auto">
      <header className="flex min-h-20 shrink-0 flex-wrap items-center gap-4 border-b border-border px-6 py-3">
        <Button asChild variant="ghost" size="smIcon" aria-label="Back to feedback">
          <Link href="/feedback">
            <ArrowLeftIcon className="size-4" />
          </Link>
        </Button>
        <div className="min-w-0 flex-1">
          <h1 title={item.title} className="truncate font-display text-2xl font-medium">
            {item.title || item.displayId}
          </h1>
          <p className="truncate font-mono text-xs text-tertiary-foreground">
            {item.displayId} · {TYPE_LABEL[item.type]} · {tester} · {item.workspace.name} · received {dateTime(item.createdAt)} ·{" "}
            {SOURCE_LABEL[item.source]}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <StatusMenu
            open={statusOpen}
            onOpenChange={setStatusOpen}
            current={item.status}
            onPick={(s) => void flow.request([item], s)}
            trigger={
              <MenuButton shortcut="S" aria-label="Status">
                <StatusPill status={item.status} />
              </MenuButton>
            }
          />
          <AssignMenu
            open={assignOpen}
            onOpenChange={setAssignOpen}
            current={item.assigneeEmail}
            onPick={(email) => void doAssign(email)}
            trigger={
              <MenuButton shortcut="A" aria-label="Assignee">
                <Initials email={item.assigneeEmail} name={adminName(admins, item.assigneeEmail)} className="size-5 text-[9px]" />
                <span className="max-w-32 truncate">{item.assigneeEmail ? adminName(admins, item.assigneeEmail) : "Unassigned"}</span>
              </MenuButton>
            }
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="smIcon" aria-label="More">
                <DotsThreeIcon className="size-4" weight="bold" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              <DropdownMenuItem onClick={() => void flow.request([item], "duplicate")}>
                <ArrowsMergeIcon className="size-4" />
                Merge into…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setLinearDrawer("create")}>
                <PlusIcon className="size-4" />
                Create Linear issue
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setLinearDrawer("link")}>
                <LinkIcon className="size-4" />
                Link to Linear issue
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void copyLink()}>
                <CopyIcon className="size-4" />
                Copy link
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="outline"
            size="sm"
            disabled={!next}
            title={next ? `Next: ${next}` : "No next item in the list you came from"}
            onClick={() => router.push(`/feedback/${encodeURIComponent(next)}`)}
          >
            Next
            <ArrowRightIcon className="size-3.5" />
          </Button>
        </div>
      </header>

      <div className="space-y-6 p-6">
        {detail.duplicateOf && (
          <p className="rounded-[3px] border border-border bg-secondary px-4 py-2 text-sm">
            Merged into{" "}
            <Link href={`/feedback/${encodeURIComponent(detail.duplicateOf.displayId)}`} className="font-medium hover:underline">
              {detail.duplicateOf.displayId} · {detail.duplicateOf.title}
            </Link>
            . Its tester follows that item now.
          </p>
        )}
        <SuggestionBanner
          data={linearCard.value}
          detail={detail}
          decide={(k, ids, s) => void decide(k, ids, s)}
          onChanged={reload}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <div className="flex flex-col gap-6 min-[1200px]:flex-row min-[1200px]:items-start">
          <div className="min-w-0 flex-1 space-y-6">
            <MessageCard feedback={detail.feedback} />
            <Card>
              <CardTitle right={<span className="text-xs text-tertiary-foreground">R reply · N note</span>}>Conversation</CardTitle>
              <div className="space-y-4 px-5 py-4">
                <Conversation timeline={detail.timeline} receivedAt={item.createdAt} testerName={tester} onChanged={reload} />
                <Composer key={item.id} ref={composer} item={item} signAs={signAs} onSent={reload} openWith={openWith} />
              </div>
            </Card>
          </div>
          <aside className="w-full shrink-0 space-y-6 min-[1200px]:w-[400px]">
            <LinearCard
              data={linearCard.value}
              error={linearCard.error}
              feedbackId={item.id}
              decide={(k, ids, s) => void decide(k, ids, s)}
              onChanged={reload}
              onCreate={() => setLinearDrawer("create")}
              onLink={() => setLinearDrawer("link")}
              onOpenSettings={() => setSettingsOpen(true)}
            />
            <FromCard detail={detail} />
            <ContextCard detail={detail} />
            <TagsCard item={item} open={tagOpen} onOpenChange={setTagOpen} onChanged={reload} />
          </aside>
        </div>
        <p className="text-xs text-tertiary-foreground">
          <Kbd>S</Kbd> status · <Kbd>A</Kbd> assign to me · <Kbd>T</Kbd> tag · <Kbd>M</Kbd> merge · <Kbd>?</Kbd> all keys
        </p>
      </div>

      {flow.node}
      <CreateIssueDrawer items={linearDrawer === "create" ? [item] : null} onClose={() => setLinearDrawer(null)} onCreated={reload} />
      <LinkIssueDrawer items={linearDrawer === "link" ? [item] : null} onClose={() => setLinearDrawer(null)} onLinked={reload} />
      <SettingsDrawer
        open={settingsOpen}
        onOpenChange={(o) => {
          setSettingsOpen(o);
          if (!o) reloadCard();
        }}
      />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </main>
  );
}
