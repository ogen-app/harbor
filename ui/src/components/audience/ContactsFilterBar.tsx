"use client";

import { useMemo } from "react";
import { SmartFilterBar, type SmartFilterField, type SmartFilterToken } from "@/components/ui/smart-filter-bar";
import { DATE_OPS, FIELDS, FIELD_BY_KEY, fieldOptions, type Catalog, type FieldKey } from "./labels";
import type { Condition } from "./types";

// ContactsFilterBar wraps the shared SmartFilterBar the way TenantsFilterBar
// does: the fields come from labels.FIELDS, enum options from live data, and
// matching runs server-side (GET /api/marketing/contacts?filters=…).

export type FilterToken = SmartFilterToken<FieldKey>;

// The bar's words for the date operators (Last opened, Added, Last active).
const DATE_WORDS: Record<string, string> = { within_days: "within the last", more_than_days_ago: "more than" };

function opWord(field: FieldKey, op: string): string | null {
  const def = FIELD_BY_KEY.get(field);
  if (!def) return null;
  if (def.kind === "date") return DATE_WORDS[op] ?? null;
  if (def.kind === "set") return op === "is_not" ? (def.isNot ?? null) : op === "is" ? (def.is ?? null) : null;
  return null;
}

function opFromWord(field: FieldKey, word: string): string | null {
  const def = FIELD_BY_KEY.get(field);
  if (!def) return null;
  if (def.kind === "date") return Object.entries(DATE_WORDS).find(([, w]) => w === word)?.[0] ?? null;
  if (def.kind === "set") return word === def.isNot ? "is_not" : word === def.is ? "is" : null;
  return null;
}

// tokensToQuery turns the chips into ListContacts conditions and the name or
// email search. Chips of one set field and operator merge into one condition,
// so "Tier is Pro" and "Tier is Business" match either tier.
export function tokensToQuery(tokens: FilterToken[]): { conditions: Condition[]; q: string } {
  let q = "";
  const conditions: Condition[] = [];
  const merged = new Map<string, Condition>();
  for (const t of tokens) {
    const def = FIELD_BY_KEY.get(t.field);
    if (!def) continue;
    if (def.kind === "query") {
      q = t.value.trim();
      continue;
    }
    const op = opFromWord(t.field, t.operator);
    if (!op) continue;
    if (def.kind === "date") {
      conditions.push({ field: t.field, op, values: [t.value] });
      continue;
    }
    const key = `${t.field}:${op}`;
    const existing = merged.get(key);
    if (existing) {
      if (!existing.values.includes(t.value)) existing.values.push(t.value);
    } else {
      const c = { field: t.field, op, values: [t.value] };
      merged.set(key, c);
      conditions.push(c);
    }
  }
  return { conditions, q };
}

// queryToTokens is the way back, for a filter read from the URL. Conditions
// the bar can't show (a date before or after a day, "never") are dropped.
export function queryToTokens(conditions: Condition[], q: string): FilterToken[] {
  const out: FilterToken[] = [];
  if (q) out.push({ field: "name", operator: "contains", value: q });
  for (const c of conditions) {
    const field = c.field as FieldKey;
    const word = opWord(field, c.op);
    if (!word) continue;
    for (const v of c.values) out.push({ field, operator: word, value: v });
  }
  return out;
}

// segmentRules splits the chips into the conditions a segment can store and
// the labels of the chips it would drop (filter-only fields and the search).
export function segmentRules(tokens: FilterToken[]): { conditions: Condition[]; dropped: string[] } {
  const keep = tokens.filter((t) => FIELD_BY_KEY.get(t.field)?.segment);
  const dropped = [...new Set(tokens.filter((t) => !FIELD_BY_KEY.get(t.field)?.segment).map((t) => FIELD_BY_KEY.get(t.field)?.label ?? t.field))];
  return { conditions: tokensToQuery(keep).conditions, dropped };
}

export function ContactsFilterBar({
  tokens,
  onTokensChange,
  catalog,
  inputRef,
}: {
  tokens: FilterToken[];
  onTokensChange: (t: FilterToken[]) => void;
  catalog: Catalog;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const fields = useMemo(
    () =>
      FIELDS.map((f): SmartFilterField<FieldKey> => {
        if (f.kind === "query") {
          return { key: f.key, label: f.label, type: "text", operators: ["contains"], valuePlaceholder: "name or email" };
        }
        if (f.kind === "date") {
          return {
            key: f.key,
            label: f.label,
            type: "number",
            operators: DATE_OPS.filter((o) => !o.never).map((o) => o.label),
            valuePlaceholder: "days",
            displayValue: (v) => `${v} days`,
          };
        }
        const options = fieldOptions(f.key, catalog);
        const labels = new Map(options.map((o) => [o.value, o.label]));
        const label = (v: string) => labels.get(v) ?? v;
        // Role reads "Role is Owner"; "is not" adds nothing with two roles.
        const operators = f.key === "role" ? [f.is!] : [f.is!, f.isNot!];
        return {
          key: f.key,
          label: f.label,
          type: "enum",
          operators,
          options: options.map((o) => o.value),
          optionLabel: label,
          displayValue: label,
        };
      }),
    [catalog],
  );

  return (
    <SmartFilterBar
      fields={fields}
      tokens={tokens}
      onTokensChange={onTokensChange}
      inputRef={inputRef}
      emptyPlaceholder="Filter by name or email, status, topic, tier, group, list…"
    />
  );
}
