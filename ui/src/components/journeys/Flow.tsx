"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ClockIcon,
  LightningIcon,
  PlusIcon,
  SignOutIcon,
  TrashIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { errorMessage } from "@/components/audience/api";
import { BILLING_STATUSES, fmtCount } from "@/components/audience/labels";
import type { Topic } from "@/components/audience/types";
import { billingStatusLabel } from "@/components/billing/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { saveVersion } from "./api";
import {
  exitSentence,
  fmtPct,
  fmtWait,
  fmtWindow,
  RULES,
  ruleSentence,
  stepTitle,
  templateProblem,
  TRIGGERS,
} from "./labels";
import type { StepCatalog } from "./JourneyEditor";
import type { EmailTemplate, Journey, JourneyDetail, JourneyStats, JourneyStep } from "./types";
import { hasIssues, MAX_STEPS, stepIssues, type StepIssues } from "./validate";

// A step being edited, with a key that stays put while its uid is empty.
interface Draft {
  key: string;
  step: JourneyStep;
}

let nextKey = 0;
const newKey = () => `new-${++nextKey}`;

function drafts(steps: JourneyStep[]): Draft[] {
  return steps.map((s) => ({ key: s.uid || newKey(), step: structuredClone({ ...s, skip: s.skip ?? [] }) }));
}

const SELECT = "h-9 w-full border-b border-quaternary bg-input px-3 text-[13px] outline-none focus:border-foreground disabled:opacity-60";

// Flow is a journey's steps top to bottom, each with its numbers, and the
// panel that edits the selected one. Edits stay local until they're saved
// as the next version.
export function Flow({
  detail,
  catalog,
  editable: canEdit,
  onSaved,
}: {
  detail: JourneyDetail;
  catalog: StepCatalog;
  editable: boolean;
  onSaved: (j: Journey) => void;
}) {
  const journey = detail.journey;
  const { templates, topics } = catalog;
  const [items, setItems] = useState<Draft[]>(() => drafts(journey.steps));
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // While a save is running the steps are locked: the request carries them
  // as they were, and an edit made meanwhile would be lost.
  const editable = canEdit && !saving;

  const stats = useMemo(() => new Map(detail.stepStats.map((s) => [s.uid, s.stats])), [detail.stepStats]);
  const activeTopics = useMemo(() => new Set(topics.filter((t) => !t.archivedAt).map((t) => t.key)), [topics]);
  const topicName = (key: string) => topics.find((t) => t.key === key)?.name ?? key;

  const original = useMemo(() => JSON.stringify(journey.steps.map(normalize)), [journey.steps]);
  const dirty = JSON.stringify(items.map((d) => normalize(d.step))) !== original;
  const issues = useMemo(() => new Map(items.map((d) => [d.key, stepIssues(d.step, templates, activeTopics)])), [items, templates, activeTopics]);
  const blocked = [...issues.values()].some(hasIssues) || items.length === 0;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const selectedIndex = items.findIndex((d) => d.key === selected);
  const current = selectedIndex >= 0 ? items[selectedIndex] : null;
  const stepTopics = [...new Set(items.map((d) => d.step.topic).filter(Boolean))].map(topicName);

  const update = (key: string, patch: Partial<JourneyStep>) =>
    setItems((all) => all.map((d) => (d.key === key ? { ...d, step: { ...d.step, ...patch } } : d)));

  const move = (key: string, by: -1 | 1) =>
    setItems((all) => {
      const i = all.findIndex((d) => d.key === key);
      const j = i + by;
      if (i < 0 || j < 0 || j >= all.length) return all;
      const next = [...all];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const add = () => {
    const last = items.at(-1)?.step;
    const d: Draft = {
      key: newKey(),
      step: { uid: "", templateKey: "", wait: { days: items.length ? 2 : 0, hours: 0 }, window: null, skip: [], topic: last?.topic ?? "" },
    };
    setItems((all) => [...all, d]);
    setSelected(d.key);
  };

  const remove = (key: string) => {
    setItems((all) => all.filter((d) => d.key !== key));
    setSelected(null);
  };

  const discard = () => {
    setItems(drafts(journey.steps));
    setSelected(null);
    setError(null);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const j = await saveVersion(journey.id, { steps: items.map((d) => d.step), baseVersion: journey.currentVersion });
      onSaved(j);
    } catch (e) {
      setError(errorMessage(e, "Couldn’t save the version."));
    } finally {
      setSaving(false);
    }
  };

  const trigger = TRIGGERS[journey.trigger];

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
      <ol className="flex min-w-0 flex-col" aria-label="Steps">
        <li className="flex items-start gap-3 border border-dashed border-quaternary bg-primary/60 px-4 py-3 text-[13px]">
          <LightningIcon className="mt-0.5 size-4 shrink-0" weight="bold" />
          <span>
            <strong className="font-semibold">Starts when</strong> {trigger ? trigger.sentence : journey.trigger}
          </span>
        </li>
        {items.map((d, i) => (
          <StepRow
            key={d.key}
            index={i}
            draft={d}
            title={stepTitle(d.step, templates)}
            topicName={d.step.topic ? topicName(d.step.topic) : ""}
            stats={d.step.uid ? stats.get(d.step.uid) : undefined}
            issues={issues.get(d.key) ?? {}}
            selected={d.key === selected}
            onSelect={() => setSelected(d.key)}
          />
        ))}
        {editable && items.length < MAX_STEPS && (
          <li className="flex">
            <Connector>
              <button type="button" onClick={add} className="flex cursor-pointer items-center gap-1.5 font-medium text-foreground hover:underline">
                <PlusIcon className="size-3.5" weight="bold" />
                Add an email
              </button>
            </Connector>
          </li>
        )}
        <li>
          <Connector>Then</Connector>
        </li>
        <li className="flex items-start gap-3 border border-dashed border-quaternary bg-primary/60 px-4 py-3 text-[13px]">
          <SignOutIcon className="mt-0.5 size-4 shrink-0" weight="bold" />
          <span>
            <strong className="font-semibold">Leaves early</strong> {exitSentence(stepTopics)}
          </span>
        </li>
      </ol>

      <aside className="sticky top-4 flex flex-col bg-primary">
        {catalog.error && (
          <div className="flex items-start gap-2 border-b border-border bg-red-500/10 px-5 py-3 text-[12px] leading-4 text-red-900">
            <WarningCircleIcon className="size-3.5 shrink-0" weight="bold" />
            <span className="flex-1">{catalog.error} The pickers below may be missing choices.</span>
            <button type="button" onClick={catalog.retry} className="shrink-0 cursor-pointer font-semibold underline">
              Retry
            </button>
          </div>
        )}
        {current ? (
          <StepPanel
            key={current.key}
            index={selectedIndex}
            count={items.length}
            draft={current}
            title={stepTitle(current.step, templates)}
            templates={templates}
            topics={topics}
            issues={issues.get(current.key) ?? {}}
            editable={editable}
            onChange={(patch) => update(current.key, patch)}
            onMove={(by) => move(current.key, by)}
            onRemove={() => remove(current.key)}
            onClose={() => setSelected(null)}
          />
        ) : (
          <div className="border-b border-border px-5 py-4 text-[13px] text-tertiary-foreground">
            {items.length ? "Select a step to change its email, wait, send window, skip rules or topic." : "Add the journey’s first email."}
          </div>
        )}
        {canEdit && (dirty || error) && (
          <div className="flex flex-col gap-3 p-5">
            <p className="bg-secondary px-3 py-2.5 text-[12px] leading-5 text-secondary-foreground">
              Saving makes <strong>version {journey.currentVersion + 1}</strong>.
              {journey.stats.waiting > 0 && (
                <>
                  {" "}
                  The <strong>{fmtCount(journey.stats.waiting)}</strong> {journey.stats.waiting === 1 ? "person" : "people"} in the journey follow it from
                  their next step, and nobody gets a step twice.
                </>
              )}
              {journey.status === "draft" && " It stays a draft until you make it live."}
            </p>
            {blocked && !error && <p className="text-[12px] text-amber-800">{items.length ? "Fix the steps marked in the flow to save." : "A version needs at least one step."}</p>}
            {error && <p className="text-[12px] text-destructive">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={discard} disabled={saving}>
                Discard
              </Button>
              <Button variant="defaultInverted" size="sm" className="disabled:opacity-40" onClick={() => void save()} disabled={saving || blocked || !dirty}>
                {saving ? "Saving…" : `Save version ${journey.currentVersion + 1}`}
              </Button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

// normalize drops what doesn't change a step, so an untouched flow isn't
// dirty.
function normalize(s: JourneyStep) {
  return { ...s, skip: s.skip ?? [], window: s.window && (s.window.from || s.window.to) ? s.window : null };
}

function Connector({ children }: { children: React.ReactNode }) {
  return (
    <div className="ml-6 flex items-center gap-2 border-l border-quaternary py-2.5 pl-4 text-[13px] text-secondary-foreground">
      <ClockIcon className="size-3.5 shrink-0 text-tertiary-foreground" />
      {children}
    </div>
  );
}

function StepRow({
  index,
  draft,
  title,
  topicName,
  stats,
  issues,
  selected,
  onSelect,
}: {
  index: number;
  draft: Draft;
  title: string;
  topicName: string;
  stats: JourneyStats | undefined;
  issues: StepIssues;
  selected: boolean;
  onSelect: () => void;
}) {
  const s = draft.step;
  const problems = Object.values(issues).filter(Boolean) as string[];
  return (
    <li className="flex flex-col">
      <Connector>
        {fmtWait(s.wait)}
        {s.window && <span className="text-tertiary-foreground">· {fmtWindow(s.window)}</span>}
      </Connector>
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className={cn(
          "flex w-full cursor-pointer items-start gap-3 border bg-primary px-4 py-3.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
          selected ? "border-[oklch(0.55_0.17_258)] ring-1 ring-[oklch(0.55_0.17_258)]" : "border-border hover:border-quaternary-foreground",
        )}
      >
        <span className="flex size-6 shrink-0 items-center justify-center bg-foreground text-[12px] font-semibold text-background tabular-nums">{index + 1}</span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-[14px] font-semibold">{title}</span>
            {!s.uid && <span className="rounded-full bg-sky-500/15 px-1.5 text-[10px] leading-4 font-semibold text-sky-800 uppercase">New</span>}
          </span>
          <span className="truncate text-[12px] text-tertiary-foreground">
            {s.templateKey ? `Template ${s.templateKey}` : "No email yet"} · {topicName || "transactional: sent even if a topic is off"}
          </span>
          {s.skip.length > 0 && (
            <span className="flex flex-wrap gap-1.5 pt-0.5">
              {s.skip.map((r) => (
                <span key={r.rule} className="border border-border bg-secondary px-2 py-0.5 text-[12px] text-secondary-foreground">
                  {ruleSentence(r)}
                </span>
              ))}
            </span>
          )}
          {problems.length > 0 && (
            <span className="flex items-center gap-1.5 pt-0.5 text-[12px] text-amber-800">
              <WarningCircleIcon className="size-3.5 shrink-0" weight="bold" />
              {problems[0]}
            </span>
          )}
        </span>
        {stats ? <StepStats stats={stats} showSkipped={stats.skipped > 0 || s.skip.length > 0} /> : !s.uid ? <span className="text-[12px] text-tertiary-foreground">Not saved yet</span> : null}
      </button>
    </li>
  );
}

function StepStats({ stats, showSkipped }: { stats: JourneyStats; showSkipped: boolean }) {
  const cells: [string, string][] = [
    ["Sent", fmtCount(stats.sent)],
    ...(showSkipped ? ([["Skipped", fmtCount(stats.skipped)]] as [string, string][]) : []),
    ["Opened", fmtPct(stats.opened, stats.sent)],
    ["Clicked", fmtPct(stats.clicked, stats.sent)],
  ];
  return (
    <span className="grid shrink-0 auto-cols-[4.25rem] grid-flow-col gap-2 text-right">
      {cells.map(([label, value]) => (
        <span key={label} className="flex flex-col">
          <span className="text-[10px] font-semibold tracking-wide text-tertiary-foreground uppercase">{label}</span>
          <span className="text-[13px] font-semibold tabular-nums">{value}</span>
        </span>
      ))}
    </span>
  );
}

// StepPanel edits one step: its email, wait, send window, skip rules and
// topic.
function StepPanel({
  index,
  count,
  draft,
  title,
  templates,
  topics,
  issues,
  editable,
  onChange,
  onMove,
  onRemove,
  onClose,
}: {
  index: number;
  count: number;
  draft: Draft;
  title: string;
  templates: Map<string, EmailTemplate>;
  topics: Topic[];
  issues: StepIssues;
  editable: boolean;
  onChange: (patch: Partial<JourneyStep>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const s = draft.step;
  const [confirmRemove, setConfirmRemove] = useState(false);
  const sorted = [...templates.values()].sort((a, b) => a.key.localeCompare(b.key));
  const activeTopics = topics.filter((t) => !t.archivedAt || t.key === s.topic);
  const unusedRules = RULES.filter((r) => !s.skip.some((x) => x.rule === r.rule));
  const disabled = !editable;

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3">
        <p className="truncate text-[13px] font-semibold">
          Step {index + 1} · {title}
        </p>
        <button type="button" aria-label="Close" onClick={onClose} className="cursor-pointer p-1 text-tertiary-foreground hover:text-foreground">
          <XIcon className="size-3.5" />
        </button>
      </div>
      <div className="flex flex-col gap-4 px-5 py-4">
        <Field label="Email" htmlFor="js-email" error={issues.email}>
          <select id="js-email" className={SELECT} value={s.templateKey} disabled={disabled} onChange={(e) => onChange({ templateKey: e.target.value })}>
            <option value="">Pick an email</option>
            {sorted.map((t) => {
              const problem = templateProblem(t);
              return (
                <option key={t.key} value={t.key} disabled={!!problem && t.key !== s.templateKey}>
                  {t.subject || t.key}
                  {problem ? ` (can’t be a step)` : ""}
                </option>
              );
            })}
            {s.templateKey && !templates.has(s.templateKey) && <option value={s.templateKey}>{s.templateKey}</option>}
          </select>
          {s.templateKey && (
            <p className="text-[12px] text-tertiary-foreground">
              Template {s.templateKey} ·{" "}
              <a href={`/email-templates?template=${encodeURIComponent(s.templateKey)}`} className="font-medium text-foreground hover:underline">
                Edit in Email templates
              </a>
            </p>
          )}
        </Field>

        <Field label={index === 0 ? "Wait after it starts" : "Wait after the step before"} error={issues.wait}>
          <div className="flex items-center gap-2">
            <NumberInput aria-label="Days" value={s.wait.days} max={90} disabled={disabled} onChange={(days) => onChange({ wait: { ...s.wait, days } })} />
            <span className="text-[13px] text-secondary-foreground">days</span>
            <NumberInput aria-label="Hours" value={s.wait.hours} max={23} disabled={disabled} onChange={(hours) => onChange({ wait: { ...s.wait, hours } })} />
            <span className="text-[13px] text-secondary-foreground">hours</span>
          </div>
        </Field>

        <Field label="Only send between" error={issues.window}>
          <label className="flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              className="size-4 accent-[#151515]"
              checked={!!s.window}
              disabled={disabled}
              onChange={(e) => onChange({ window: e.target.checked ? { from: "09:00", to: "17:00" } : null })}
            />
            Only at certain hours
          </label>
          {s.window && (
            <div className="flex items-center gap-2">
              <Input aria-label="From" inputSize="sm" type="time" className="w-28" value={s.window.from} disabled={disabled} onChange={(e) => onChange({ window: { ...s.window!, from: e.target.value } })} />
              <span className="text-[13px] text-secondary-foreground">and</span>
              <Input aria-label="To" inputSize="sm" type="time" className="w-28" value={s.window.to} disabled={disabled} onChange={(e) => onChange({ window: { ...s.window!, to: e.target.value } })} />
              <span className="text-[13px] text-secondary-foreground">UTC</span>
            </div>
          )}
          <p className="text-[12px] leading-4 text-tertiary-foreground">
            {s.window ? "Outside these hours it waits for the next window. From after to spans midnight." : "Sent as soon as the wait is over."}
          </p>
        </Field>

        <Field label="Skip this step when" error={issues.skip}>
          {s.skip.map((r, i) => (
            <div key={r.rule} className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <select
                  aria-label="Condition"
                  className={SELECT}
                  value={r.rule}
                  disabled={disabled}
                  onChange={(e) => onChange({ skip: s.skip.map((x, j) => (j === i ? { rule: e.target.value, params: [] } : x)) })}
                >
                  {RULES.filter((d) => d.rule === r.rule || !s.skip.some((x) => x.rule === d.rule)).map((d) => (
                    <option key={d.rule} value={d.rule}>
                      {d.label}
                    </option>
                  ))}
                </select>
                {editable && (
                  <button
                    type="button"
                    aria-label="Remove condition"
                    onClick={() => onChange({ skip: s.skip.filter((_, j) => j !== i) })}
                    className="cursor-pointer p-1 text-tertiary-foreground hover:text-destructive"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                )}
              </div>
              {r.rule === "billing_status_in" && (
                <div className="flex flex-wrap gap-1.5">
                  {BILLING_STATUSES.map((b) => {
                    const on = r.params.includes(b);
                    return (
                      <button
                        key={b}
                        type="button"
                        aria-pressed={on}
                        disabled={disabled}
                        onClick={() =>
                          onChange({
                            skip: s.skip.map((x, j) => (j === i ? { ...x, params: on ? x.params.filter((p) => p !== b) : [...x.params, b] } : x)),
                          })
                        }
                        className={cn(
                          "cursor-pointer border px-2 py-0.5 text-[12px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          on ? "border-foreground bg-foreground text-background" : "border-border text-secondary-foreground hover:border-foreground",
                        )}
                      >
                        {billingStatusLabel(b)}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
          {editable && unusedRules.length > 0 && (
            <button
              type="button"
              onClick={() => onChange({ skip: [...s.skip, { rule: unusedRules[0].rule, params: [] }] })}
              className="cursor-pointer self-start text-[13px] font-medium hover:underline"
            >
              {s.skip.length ? "Add a condition" : "Add a condition to skip it"}
            </button>
          )}
          <p className="text-[12px] leading-4 text-tertiary-foreground">A skipped step isn’t sent; the next one is scheduled as usual.</p>
        </Field>

        <Field label="Sent as topic" htmlFor="js-topic" error={issues.topic}>
          <select id="js-topic" className={SELECT} value={s.topic} disabled={disabled} onChange={(e) => onChange({ topic: e.target.value })}>
            <option value="">None: transactional, sent even if topics are off</option>
            {activeTopics.map((t) => (
              <option key={t.key} value={t.key}>
                {t.name}
                {t.archivedAt ? " (archived)" : ""}
              </option>
            ))}
          </select>
          <p className="text-[12px] leading-4 text-tertiary-foreground">People who turn this topic off leave the journey at this step.</p>
        </Field>

        {editable && (
          <div className="flex items-center gap-1 border-t border-border pt-3">
            <Button variant="ghost" size="sm" disabled={index === 0} onClick={() => onMove(-1)}>
              <ArrowUpIcon className="size-3.5" />
              Up
            </Button>
            <Button variant="ghost" size="sm" disabled={index === count - 1} onClick={() => onMove(1)}>
              <ArrowDownIcon className="size-3.5" />
              Down
            </Button>
            <span className="ml-auto" />
            {confirmRemove ? (
              <>
                <Button variant="ghost" size="sm" onClick={() => setConfirmRemove(false)}>
                  Keep
                </Button>
                <Button variant="destructiveInverted" size="sm" onClick={onRemove}>
                  Remove step {index + 1}?
                </Button>
              </>
            ) : (
              <Button variant="destructive" size="sm" onClick={() => (draft.step.uid ? setConfirmRemove(true) : onRemove())}>
                <TrashIcon className="size-3.5" />
                Remove
              </Button>
            )}
          </div>
        )}
        {confirmRemove && (
          <p className="text-[12px] leading-4 text-tertiary-foreground">People waiting for this step move to the one after it once the version is saved.</p>
        )}
      </div>
    </div>
  );
}

function Field({ label, htmlFor, error, children }: { label: string; htmlFor?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error && (
        <p className="flex items-center gap-1.5 text-[12px] text-amber-800">
          <WarningCircleIcon className="size-3.5 shrink-0" weight="bold" />
          {error}
        </p>
      )}
    </div>
  );
}

function NumberInput({ value, max, onChange, disabled, ...rest }: { value: number; max: number; onChange: (n: number) => void; disabled?: boolean; "aria-label": string }) {
  return (
    <Input
      {...rest}
      inputSize="sm"
      type="number"
      min={0}
      max={max}
      className="w-20 text-right tabular-nums"
      value={Number.isFinite(value) ? value : ""}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value === "" ? 0 : Math.trunc(Number(e.target.value)))}
    />
  );
}
