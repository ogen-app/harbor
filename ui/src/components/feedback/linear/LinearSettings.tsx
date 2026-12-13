"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { dateTime } from "../labels";
import * as lin from "./api";
import type { Label, LinearDefaults, LinearSettings as Settings, LinearStatus, Project, Team } from "./types";

const SELECT =
  "h-8 w-full rounded-none border-b border-quaternary bg-input px-2 text-sm text-foreground outline-none focus:border-foreground";

const TYPES: { key: "bug" | "idea"; label: string }[] = [
  { key: "bug", label: "Bug" },
  { key: "idea", label: "Idea" },
];

// The mapping, as the settings show it. Only Todo and In progress can switch
// between automatic and suggested; the rest is fixed.
const MAPPING_ROWS: { state: string; feedback: string; key?: "unstarted" | "started"; fixed?: string; testers: string }[] = [
  { state: "Triage, Backlog, Todo", feedback: "Backlog", key: "unstarted", testers: "not told" },
  { state: "In progress", feedback: "In development", key: "started", testers: "told once" },
  { state: "Done", feedback: "Done", fixed: "Suggest only", testers: "told when you confirm" },
  { state: "Canceled", feedback: "no change", fixed: "Asks for a decision", testers: "not told" },
  { state: "Canceled as a duplicate", feedback: "follows the canonical issue", fixed: "Automatic", testers: "not told" },
];

function Defaults({
  value,
  teams,
  onChange,
}: {
  value: LinearDefaults;
  teams: Team[];
  onChange: (v: LinearDefaults) => void;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  useEffect(() => {
    if (!value.teamId) return;
    let live = true;
    Promise.all([lin.projects(value.teamId), lin.labels(value.teamId)])
      .then(([p, l]) => {
        if (!live) return;
        setProjects(p.items);
        setLabels(l.items);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [value.teamId]);
  return (
    <div className="grid grid-cols-2 gap-2">
      <select aria-label="Team" className={SELECT} value={value.teamId} onChange={(e) => onChange({ teamId: e.target.value, projectId: "", labelIds: [] })}>
        <option value="">No issue suggested</option>
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {t.key} · {t.name}
          </option>
        ))}
      </select>
      <select
        aria-label="Project"
        className={SELECT}
        value={value.projectId}
        disabled={!value.teamId}
        onChange={(e) => onChange({ ...value, projectId: e.target.value })}
      >
        <option value="">No project</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {value.teamId && (
        <span className="col-span-2 flex flex-wrap gap-1.5">
          {labels.map((l) => {
            const on = value.labelIds.includes(l.id);
            return (
              <button
                key={l.id}
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ ...value, labelIds: on ? value.labelIds.filter((x) => x !== l.id) : [...value.labelIds, l.id] })}
                className={`cursor-pointer rounded-full border px-2 py-0.5 text-xs ${on ? "border-foreground bg-secondary" : "border-border text-tertiary-foreground"}`}
              >
                {l.name}
              </button>
            );
          })}
        </span>
      )}
    </div>
  );
}

// LinearSettings is the Linear section of the Feedback settings drawer: the
// connection, where new issues go, and how linked issues move feedback.
export function LinearSettings() {
  const toast = useToast();
  const [status, setStatus] = useState<LinearStatus | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    lin.getStatus().then(setStatus).catch(() => {});
    lin.getSettings().then(setSettings).catch(() => {});
    lin
      .teams()
      .then((t) => setTeams(t.items))
      .catch(() => {});
  };
  useEffect(load, []);

  const empty: LinearDefaults = { teamId: "", projectId: "", labelIds: [] };

  const save = async () => {
    if (!settings) return;
    setBusy(true);
    setError(null);
    try {
      setSettings(await lin.saveSettings({ defaults: settings.defaults, mapping: settings.mapping }));
      toast("Linear settings saved.");
    } catch (e) {
      setError(lin.linearError(e, "Couldn’t save the Linear settings."));
    } finally {
      setBusy(false);
    }
  };

  const toggleConnection = async () => {
    setBusy(true);
    try {
      if (status?.connected) await lin.disconnect();
      else await lin.connect();
      load();
    } catch (e) {
      toast(lin.linearError(e, "Couldn’t change the connection."), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4 border-t border-border py-5">
      <h3 className="text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">Linear</h3>

      {!status ? (
        <p className="text-sm text-tertiary-foreground">Loading…</p>
      ) : !status.configured ? (
        <p className="text-sm text-secondary-foreground">
          Linear isn’t connected: Harbor needs <code className="font-mono">LINEAR_CLIENT_ID</code> and{" "}
          <code className="font-mono">LINEAR_CLIENT_SECRET</code>.
        </p>
      ) : (
        <div className="space-y-1 text-sm">
          <p className="flex items-center justify-between gap-3">
            <span>
              {status.connected ? "Connected to" : "Not connected:"} <b>{status.workspace || "Linear"}</b> as Ogen Harbor
              {status.error && <span className="text-destructive"> · {status.error}</span>}
            </span>
            <Button variant="outline" size="sm" onClick={() => void toggleConnection()} disabled={busy}>
              {status.connected ? "Disconnect" : "Reconnect"}
            </Button>
          </p>
          {status.revokedAt && <p className="text-xs text-destructive">Linear revoked the app on {dateTime(status.revokedAt)}.</p>}
          <p className="text-xs text-tertiary-foreground">
            Webhook: last event {lin.ago(status.lastWebhookAt)} · Reconcile: {lin.ago(status.lastReconcileAt)}
            {status.lastReconcileAt && `, ${status.reconcileIssues} issues, ${status.reconcileChanges} changes`}
          </p>
        </div>
      )}

      {settings && status?.configured && (
        <>
          <div className="space-y-3">
            <p className="text-sm">Where new issues go</p>
            {TYPES.map((t) => (
              <div key={t.key} className="grid grid-cols-[4rem_1fr] items-start gap-3">
                <span className="pt-1.5 text-sm text-secondary-foreground">{t.label}</span>
                <Defaults
                  teams={teams}
                  value={settings.defaults[t.key] ?? empty}
                  onChange={(v) => setSettings({ ...settings, defaults: { ...settings.defaults, [t.key]: v } })}
                />
              </div>
            ))}
            <p className="text-xs text-tertiary-foreground">Questions and praise get no issue suggested.</p>
          </div>

          <div className="space-y-2">
            <p className="text-sm">When a linked issue changes</p>
            <table className="w-full text-xs">
              <thead className="text-left text-tertiary-foreground">
                <tr>
                  <th className="py-1 font-medium">Linear</th>
                  <th className="py-1 font-medium">Feedback</th>
                  <th className="py-1 font-medium">Mode</th>
                  <th className="py-1 font-medium">Testers</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {MAPPING_ROWS.map((r) => (
                  <tr key={r.state}>
                    <td className="py-1.5 pr-2">{r.state}</td>
                    <td className="py-1.5 pr-2">{r.feedback}</td>
                    <td className="py-1.5 pr-2">
                      {r.key ? (
                        <select
                          aria-label={`Mode for ${r.state}`}
                          className="h-7 rounded-none border-b border-quaternary bg-input px-1 text-xs outline-none"
                          value={settings.mapping[r.key]}
                          onChange={(e) =>
                            setSettings({ ...settings, mapping: { ...settings.mapping, [r.key!]: e.target.value as "auto" | "suggest" } })
                          }
                        >
                          <option value="auto">Automatic</option>
                          <option value="suggest">Suggest</option>
                        </select>
                      ) : (
                        r.fixed
                      )}
                    </td>
                    <td className="py-1.5 text-tertiary-foreground">{r.testers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-tertiary-foreground">
              Linear never moves feedback back, and never over a status an admin set by hand; those become suggestions.
            </p>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end">
            <Button variant="outline" size="sm" onClick={() => void save()} disabled={busy}>
              Save Linear settings
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
