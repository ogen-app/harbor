"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeftIcon, ArrowRightIcon, CaretDownIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/toast";
import { Card } from "@/components/feedback/bits";
import { cn } from "@/lib/utils";
import { createAudience, deleteAudience, errorMessage, getAudience, previewAudience, updateAudience, type ContactQuery } from "./api";
import {
  DATE_OPS,
  FIELD_BY_KEY,
  RULE_LABEL,
  SEGMENT_FIELDS,
  fieldOptions,
  fmtCount,
  plural,
  type FieldKey,
} from "./labels";
import type { Audience, Condition, Preview, Rules } from "./types";
import type { AudienceData } from "./useCatalog";

// The operators a rule offers, by the kind of field.
const SET_OPS = [
  { op: "is", label: "is any of" },
  { op: "is_not", label: "is none of" },
];

const DATE_RULE_OPS = [
  ...DATE_OPS.filter((o) => !o.never),
  { op: "after", label: "after" },
  { op: "before", label: "before" },
];

function opsFor(field: FieldKey) {
  if (FIELD_BY_KEY.get(field)?.kind !== "date") return SET_OPS;
  return field === "last_active" ? [...DATE_RULE_OPS, { op: "never", label: "never" }] : DATE_RULE_OPS;
}

function blankRule(field: FieldKey = "tier"): Condition {
  return { field, op: opsFor(field)[0].op, values: [] };
}

// complete says whether a rule can be counted yet.
function complete(c: Condition): boolean {
  if (c.op === "never") return true;
  return c.values.some((v) => v.trim() !== "");
}

// The Contacts filter bar shows "is", "is not" and day-count rules, and it
// merges chips of one field and operator into one rule ("in list A or B").
// Unsaved rules open there only when that keeps their meaning; anything else
// opens by the saved segment's id.
function filterable(rules: Rules): boolean {
  if (rules.match !== "all") return false;
  const seen = new Set<string>();
  for (const c of rules.conditions) {
    if (!["is", "is_not", "within_days", "more_than_days_ago"].includes(c.op)) return false;
    if (c.op === "is" || c.op === "is_not") {
      const key = `${c.field}:${c.op}`;
      if (seen.has(key)) return false;
      seen.add(key);
    }
  }
  return true;
}

const selectClass =
  "h-9 min-w-0 cursor-pointer border-b border-quaternary bg-input px-2 text-sm outline-none focus-visible:border-foreground";

// SegmentBuilder edits a segment: a name, "match all/any", rule rows and a
// live count of the matches with each topic's reach.
export function SegmentBuilder({
  id,
  draft,
  data,
  onClose,
  onSaved,
  onDeleted,
  onOpenContacts,
}: {
  id: string | null;
  draft: Condition[] | null;
  data: AudienceData;
  onClose: () => void;
  onSaved: (a: Audience) => void;
  onDeleted: () => void;
  onOpenContacts: (q: ContactQuery) => void;
}) {
  const toast = useToast();
  const { catalog } = data;
  const [name, setName] = useState("");
  const [match, setMatch] = useState<"all" | "any">("all");
  const [conditions, setConditions] = useState<Condition[]>(() => (draft && draft.length ? draft : [blankRule()]));
  const [loading, setLoading] = useState(!!id);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(!id);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    getAudience(id, controller.signal)
      .then((a) => {
        setName(a.name);
        setMatch(a.rules?.match === "any" ? "any" : "all");
        setConditions(a.rules?.conditions.length ? a.rules.conditions : [blankRule()]);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(errorMessage(e, "Couldn’t load the segment."));
        setLoading(false);
      });
    return () => controller.abort();
  }, [id]);

  const rules = useMemo<Rules>(() => ({ match, conditions: conditions.filter(complete) }), [match, conditions]);
  const rulesKey = JSON.stringify(rules);

  // Count again a beat after the rules stop changing.
  useEffect(() => {
    if (loading) return;
    const controller = new AbortController();
    const t = window.setTimeout(() => {
      previewAudience({ rules: JSON.parse(rulesKey) as Rules }, controller.signal)
        .then((p) => {
          setPreview(p);
          setPreviewError(null);
        })
        .catch((e: unknown) => {
          if (!controller.signal.aborted) setPreviewError(errorMessage(e, "Couldn’t count the matches."));
        });
    }, 350);
    return () => {
      window.clearTimeout(t);
      controller.abort();
    };
  }, [rulesKey, loading]);

  const edit = (i: number, next: Condition) => {
    setConditions((cs) => cs.map((c, j) => (j === i ? next : c)));
    setDirty(true);
  };

  const save = async () => {
    if (!name.trim()) {
      setSaveError("Give the segment a name.");
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const a = id
        ? await updateAudience(id, { name: name.trim(), rules })
        : await createAudience({ name: name.trim(), kind: "segment", rules });
      toast(id ? `Saved ${a.name}.` : `Created ${a.name}.`);
      setDirty(false);
      onSaved(a);
    } catch (e) {
      setSaveError(errorMessage(e, "Couldn’t save the segment."));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!id) return;
    try {
      await deleteAudience(id);
      toast(`Deleted ${name}.`);
      onDeleted();
    } catch (e) {
      toast(errorMessage(e, "Couldn’t delete it."), { tone: "error" });
      setConfirmDelete(false);
    }
  };

  const openAll = (): ContactQuery | null => {
    if (id && !dirty) return { conditions: [], q: "", audience: id };
    if (filterable(rules)) return { conditions: rules.conditions, q: "", audience: "" };
    return null;
  };
  const allQuery = openAll();
  const topics = catalog.topics.filter((t) => !t.archivedAt);
  const reach = new Map((preview?.topics ?? []).map((t) => [t.key, t.reach]));

  if (loadError) {
    return (
      <Card className="p-6">
        <p className="text-sm text-destructive">{loadError}</p>
        <Button variant="outline" size="sm" className="mt-3" onClick={onClose}>
          Back to lists and segments
        </Button>
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="smIcon" aria-label="Back to lists and segments" onClick={onClose}>
            <ArrowLeftIcon className="size-4" />
          </Button>
          <h2 className="text-sm font-medium text-foreground">{id ? name || "Segment" : "New segment"}</h2>
        </div>
        <div className="flex items-center gap-2">
          {id &&
            (confirmDelete ? (
              <>
                <span className="text-xs text-secondary-foreground">Delete this segment? No contact is removed.</span>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                  Keep
                </Button>
                <Button variant="destructiveInverted" size="sm" onClick={() => void remove()}>
                  Delete
                </Button>
              </>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(true)}>
                Delete
              </Button>
            ))}
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="defaultInverted" size="sm" onClick={() => void save()} disabled={saving || loading || (!!id && !dirty)}>
            {saving ? "Saving…" : "Save segment"}
          </Button>
        </div>
      </div>

      {loading ? (
        <p className="p-6 text-sm text-tertiary-foreground">Loading…</p>
      ) : (
        <div className="grid gap-px bg-border lg:grid-cols-[minmax(0,1.6fr)_minmax(18rem,1fr)]">
          <div className="space-y-5 bg-primary p-6">
            <div className="max-w-md space-y-1.5">
              <Label htmlFor="segment-name">Name</Label>
              <Input
                id="segment-name"
                value={name}
                autoFocus={!id}
                placeholder="Active Pro and Business owners"
                onChange={(e) => {
                  setName(e.target.value);
                  setDirty(true);
                }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-sm text-secondary-foreground">
              Contacts who match
              <select
                aria-label="Match all or any"
                value={match}
                onChange={(e) => {
                  setMatch(e.target.value as "all" | "any");
                  setDirty(true);
                }}
                className={selectClass}
              >
                <option value="all">all of these rules</option>
                <option value="any">any of these rules</option>
              </select>
            </div>

            <div className="space-y-2">
              {conditions.map((c, i) => (
                <RuleRow
                  key={i}
                  joiner={i === 0 ? "Where" : match === "any" ? "or" : "and"}
                  rule={c}
                  data={data}
                  onChange={(next) => edit(i, next)}
                  onRemove={() => {
                    setConditions((cs) => (cs.length === 1 ? [blankRule()] : cs.filter((_, j) => j !== i)));
                    setDirty(true);
                  }}
                />
              ))}
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setConditions((cs) => [...cs, blankRule()]);
                setDirty(true);
              }}
            >
              <PlusIcon className="size-3.5" />
              Add rule
            </Button>
            <p className="text-xs text-tertiary-foreground">
              A segment says who. The topic is picked on each broadcast, so it isn’t a rule here.
            </p>
            {saveError && <p className="text-sm text-destructive">{saveError}</p>}
          </div>

          <aside className="space-y-5 bg-primary p-6" aria-live="polite">
            <div>
              <h3 className="text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">Matches</h3>
              {previewError ? (
                <p className="mt-2 text-sm text-destructive">{previewError}</p>
              ) : preview ? (
                <>
                  <p className="mt-1 font-display text-3xl font-medium tabular-nums">{fmtCount(preview.count)}</p>
                  <p className="text-sm text-secondary-foreground">
                    {preview.count === 1 ? "contact" : "contacts"} in {plural(preview.workspaceCount, "workspace")}
                  </p>
                  <p className="mt-1 text-xs text-tertiary-foreground">Counted now and again when a broadcast sends.</p>
                </>
              ) : (
                <p className="mt-2 text-sm text-tertiary-foreground">Counting…</p>
              )}
            </div>

            {preview && topics.length > 0 && (
              <div>
                <h3 className="text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">
                  Would get a broadcast sent as
                </h3>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {topics.map((t) => (
                    <li key={t.key} className="flex items-center justify-between gap-3">
                      <span className="truncate text-secondary-foreground">{t.name}</span>
                      <span className="tabular-nums">{fmtCount(reach.get(t.key) ?? 0)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {preview && preview.sample.length > 0 && (
              <div>
                <h3 className="text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">
                  First matches{" "}
                  <span className="font-normal normal-case">
                    · {preview.sample.length} of {fmtCount(preview.count)}
                  </span>
                </h3>
                <ul className="mt-2 divide-y divide-border text-sm">
                  {preview.sample.map((c) => {
                    const w = c.workspaces.find((x) => x.role === "owner") ?? c.workspaces[0];
                    return (
                      <li key={c.id} className="flex items-center gap-3 py-2">
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-foreground">{c.name || c.email}</span>
                          {c.name && <span className="truncate text-xs text-tertiary-foreground">{c.email}</span>}
                        </span>
                        <span className="flex min-w-0 flex-col items-end text-xs text-tertiary-foreground">
                          <span className="truncate">{w?.tenantName ?? ""}</span>
                          <span>{w?.tierName ?? ""}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {allQuery ? (
                  <Button variant="ghost" size="sm" className="mt-2 -ml-3" onClick={() => onOpenContacts(allQuery)}>
                    Open all {fmtCount(preview.count)} in Contacts
                    <ArrowRightIcon className="size-3.5" />
                  </Button>
                ) : (
                  <p className="mt-2 text-xs text-tertiary-foreground">Save the segment to open all its matches in Contacts.</p>
                )}
              </div>
            )}
          </aside>
        </div>
      )}
    </Card>
  );
}

function RuleRow({
  joiner,
  rule,
  data,
  onChange,
  onRemove,
}: {
  joiner: string;
  rule: Condition;
  data: AudienceData;
  onChange: (c: Condition) => void;
  onRemove: () => void;
}) {
  const field = rule.field as FieldKey;
  const def = FIELD_BY_KEY.get(field);
  const ops = opsFor(field);
  return (
    <div className="grid grid-cols-[3.5rem_minmax(0,11rem)_minmax(0,9rem)_minmax(0,1fr)_2rem] items-center gap-2">
      <span className="text-right text-sm text-tertiary-foreground">{joiner}</span>
      <select
        aria-label="Field"
        value={field}
        onChange={(e) => onChange(blankRule(e.target.value as FieldKey))}
        className={selectClass}
      >
        {SEGMENT_FIELDS.map((f) => (
          <option key={f.key} value={f.key}>
            {RULE_LABEL[f.key] ?? f.label}
          </option>
        ))}
      </select>
      <select
        aria-label="Operator"
        value={rule.op}
        onChange={(e) => {
          const op = e.target.value;
          const wasDate = rule.op === "after" || rule.op === "before";
          const isDate = op === "after" || op === "before";
          // A day count and a date don't carry over into each other.
          onChange({ ...rule, op, values: op === "never" || wasDate !== isDate ? [] : rule.values });
        }}
        className={selectClass}
      >
        {ops.map((o) => (
          <option key={o.op} value={o.op}>
            {o.label}
          </option>
        ))}
      </select>
      <div className="min-w-0">
        {def?.kind === "date" ? (
          rule.op === "never" ? null : rule.op === "after" || rule.op === "before" ? (
            <Input
              type="date"
              inputSize="sm"
              aria-label="Date"
              value={rule.values[0] ?? ""}
              onChange={(e) => onChange({ ...rule, values: [e.target.value] })}
              className="max-w-44"
            />
          ) : (
            <span className="flex items-center gap-2">
              <Input
                type="number"
                min={1}
                inputSize="sm"
                aria-label="Days"
                value={rule.values[0] ?? ""}
                onChange={(e) => onChange({ ...rule, values: [e.target.value] })}
                className="w-20"
              />
              <span className="text-sm text-secondary-foreground">{rule.op === "more_than_days_ago" ? "days ago" : "days"}</span>
            </span>
          )
        ) : (
          <ValuePicker field={field} values={rule.values} data={data} onChange={(values) => onChange({ ...rule, values })} />
        )}
      </div>
      <Button variant="ghost" size="smIcon" aria-label="Remove rule" onClick={onRemove}>
        <XIcon className="size-3.5" />
      </Button>
    </div>
  );
}

function ValuePicker({
  field,
  values,
  data,
  onChange,
}: {
  field: FieldKey;
  values: string[];
  data: AudienceData;
  onChange: (v: string[]) => void;
}) {
  const options = fieldOptions(field, data.catalog);
  const label = (v: string) => options.find((o) => o.value === v)?.label ?? v;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex min-h-9 w-full cursor-pointer flex-wrap items-center gap-1 border-b border-quaternary bg-input px-2 py-1 text-left text-sm outline-none focus-visible:border-foreground",
          )}
        >
          {values.length === 0 ? (
            <span className="text-tertiary-foreground">Pick…</span>
          ) : (
            values.map((v) => (
              <span key={v} className="rounded-[3px] bg-secondary px-1.5 py-0.5 text-xs text-foreground">
                {label(v)}
              </span>
            ))
          )}
          <CaretDownIcon className="ml-auto size-3 text-tertiary-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 min-w-52 overflow-y-auto">
        {options.length === 0 && <p className="px-2 py-1.5 text-sm text-tertiary-foreground">Nothing to pick yet.</p>}
        {options.map((o) => (
          <DropdownMenuCheckboxItem
            key={o.value}
            checked={values.includes(o.value)}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(on) => onChange(on ? [...values, o.value] : values.filter((v) => v !== o.value))}
          >
            {o.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
