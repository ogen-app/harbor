"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Loader } from "@/components/ui/loader";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/components/auth/AuthProvider";
import { cn } from "@/lib/utils";
import { refreshFeedbackCounts } from "../useFeedbackCounts";
import type { FeedbackSummary } from "../types";
import * as lin from "./api";
import type { Cycle, Label, Project, Team, User } from "./types";

const SELECT =
  "h-9 w-full rounded-none border-b border-quaternary bg-input px-3 text-sm text-foreground outline-none focus:border-foreground disabled:opacity-50";

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("block space-y-1", className)}>
      <span className="text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">{label}</span>
      {children}
    </label>
  );
}

interface Form {
  title: string;
  description: string;
  teamId: string;
  projectId: string;
  priority: number;
  assigneeId: string;
  cycleId: string;
  labelIds: string[];
  thenBacklog: boolean;
}

// CreateIssueDrawer makes one Linear issue from one or more feedback items,
// prefilled from them and the defaults for their type, and links them to it.
export function CreateIssueDrawer({
  items,
  onClose,
  onCreated,
}: {
  items: FeedbackSummary[] | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const open = items !== null && items.length > 0;
  const toast = useToast();
  const { user } = useAuth();
  const [form, setForm] = useState<Form | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [teamList, setTeams] = useState<Team[]>([]);
  const [projectList, setProjects] = useState<Project[]>([]);
  const [labelList, setLabels] = useState<Label[]>([]);
  const [cycleList, setCycles] = useState<Cycle[]>([]);
  const [userList, setUsers] = useState<User[]>([]);
  const [projectQuery, setProjectQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The form is set up once per selection: a parent re-render (the card's
  // 30 s poll) hands a new array with the same items, which must not reset
  // what the admin typed.
  const selection = items?.map((i) => i.id).join(",") ?? "";
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  });

  // Open: the draft from the items, and the team-independent pickers.
  useEffect(() => {
    const items = itemsRef.current;
    if (!open || !items) return;
    setForm(null);
    setLoadError(null);
    setError(null);
    setProjectQuery("");
    Promise.all([lin.draft(items.map((i) => i.id)), lin.teams(), lin.users()])
      .then(([d, t, u]) => {
        if (!t.connected) {
          setLoadError("Linear isn’t connected. Connect it in Feedback settings.");
          return;
        }
        setTeams(t.items);
        setUsers(u.items);
        setForm({
          title: d.title,
          description: d.description,
          teamId: d.teamId || t.items[0]?.id || "",
          projectId: d.projectId,
          priority: d.priority,
          assigneeId: "",
          cycleId: "",
          labelIds: d.labelIds,
          thenBacklog: true,
        });
      })
      .catch((e: unknown) => setLoadError(lin.linearError(e, "Couldn’t open Linear.")));
  }, [open, selection]);

  // A team brings its own projects, labels and cycles.
  const teamId = form?.teamId ?? "";
  useEffect(() => {
    if (!teamId) return;
    let live = true;
    Promise.all([lin.projects(teamId), lin.labels(teamId), lin.cycles(teamId)])
      .then(([p, l, c]) => {
        if (!live) return;
        setProjects(p.items);
        setLabels(l.items);
        setCycles(c.items);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [teamId]);

  if (!items) return null;
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const shownProjects = projectList.filter((p) => p.name.toLowerCase().includes(projectQuery.trim().toLowerCase()));

  const submit = async () => {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      const issue = await lin.createIssue({ ...form, feedbackIds: items.map((i) => i.id) });
      const where = projectList.find((p) => p.id === form.projectId)?.name;
      toast(`${issue.identifier} created${where ? ` in ${where}` : ""}.`, {
        action: issue.url ? { label: "Open in Linear", onClick: () => window.open(issue.url, "_blank", "noreferrer") } : undefined,
      });
      if (form.thenBacklog) void refreshFeedbackCounts();
      onCreated();
      onClose();
    } catch (e) {
      setError(lin.linearError(e, "Couldn’t create the issue."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Create Linear issue</DrawerTitle>
          <DrawerDescription>
            From {items.length === 1 ? items[0].displayId : `${items.length} items`}. Harbor links them and adds a card on the
            issue that links back here.
          </DrawerDescription>
        </DrawerHeader>
        <DrawerBody className="space-y-4">
          {loadError ? (
            <p className="text-sm text-destructive">{loadError}</p>
          ) : !form ? (
            <div className="flex items-center gap-2 text-sm text-tertiary-foreground">
              <Loader className="size-4" />
              Loading Linear…
            </div>
          ) : (
            <>
              <Field label="Title">
                <Input inputSize="sm" maxLength={255} value={form.title} onChange={(e) => set({ title: e.target.value })} />
              </Field>
              <div className="grid grid-cols-2 gap-4">
                <Field label="Team">
                  <select className={SELECT} value={form.teamId} onChange={(e) => set({ teamId: e.target.value, projectId: "", cycleId: "", labelIds: [] })}>
                    {teamList.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.key} · {t.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Project">
                  {projectList.length > 8 && (
                    <Input
                      inputSize="sm"
                      placeholder="Search projects"
                      className="mb-1"
                      value={projectQuery}
                      onChange={(e) => setProjectQuery(e.target.value)}
                    />
                  )}
                  <select className={SELECT} value={form.projectId} onChange={(e) => set({ projectId: e.target.value })}>
                    <option value="">No project</option>
                    {shownProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Priority">
                  <select className={SELECT} value={form.priority} onChange={(e) => set({ priority: Number(e.target.value) })}>
                    {lin.PRIORITY_LABEL.map((label, i) => (
                      <option key={label} value={i}>
                        {label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Assignee">
                  <select className={SELECT} value={form.assigneeId} onChange={(e) => set({ assigneeId: e.target.value })}>
                    <option value="">Unassigned</option>
                    {userList.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.displayName || u.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Cycle" className="col-span-2">
                  <select className={SELECT} value={form.cycleId} onChange={(e) => set({ cycleId: e.target.value })}>
                    <option value="">No cycle</option>
                    {cycleList.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name || `Cycle ${c.number}`}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label="Labels">
                <span className="flex flex-wrap gap-1.5 pt-1">
                  {labelList.map((l) => {
                    const on = form.labelIds.includes(l.id);
                    return (
                      <button
                        key={l.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => set({ labelIds: on ? form.labelIds.filter((x) => x !== l.id) : [...form.labelIds, l.id] })}
                        className={cn(
                          "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs",
                          on ? "border-foreground bg-secondary" : "border-border text-tertiary-foreground",
                        )}
                      >
                        <span className="size-2 rounded-full" style={{ background: l.color || "#999" }} />
                        {l.name}
                      </button>
                    );
                  })}
                  {labelList.length === 0 && <span className="text-xs text-tertiary-foreground">This team has no labels.</span>}
                </span>
              </Field>
              <Field label="Description">
                <Textarea rows={10} className="font-mono text-xs" value={form.description} onChange={(e) => set({ description: e.target.value })} />
                <span className="text-xs text-tertiary-foreground">Markdown. Tester names and emails are left out.</span>
              </Field>
              <div className="space-y-3 border-t border-border pt-4">
                <div className="flex items-center justify-between gap-4 text-sm">
                  <span>Attach a link back to Harbor</span>
                  <Switch label="Attach a link back" checked onChange={() => {}} disabled />
                </div>
                <div className="flex items-center justify-between gap-4 text-sm text-tertiary-foreground">
                  <span>Copy the testers’ images into Linear (not yet)</span>
                  <Switch label="Copy images" checked={false} onChange={() => {}} disabled />
                </div>
                <div className="flex items-center justify-between gap-4 text-sm">
                  <span>
                    Then move the {items.length === 1 ? "item" : `${items.length} items`} to Backlog and tell the testers
                  </span>
                  <Switch label="Then move to Backlog" checked={form.thenBacklog} onChange={(v) => set({ thenBacklog: v })} />
                </div>
              </div>
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
            </>
          )}
        </DrawerBody>
        <DrawerFooter className="justify-between">
          <span className="text-xs text-tertiary-foreground">As {user?.name || user?.email} (via Ogen Harbor)</span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button variant="defaultInverted" onClick={submit} disabled={!form || busy || !form.title.trim() || !form.teamId}>
              {busy ? "Creating…" : "Create issue"}
            </Button>
          </div>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
