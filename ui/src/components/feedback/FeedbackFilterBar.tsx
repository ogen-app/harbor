"use client";

import { useMemo } from "react";
import { SmartFilterBar, type SmartFilterField, type SmartFilterToken } from "@/components/ui/smart-filter-bar";
import { useAudienceCatalog } from "@/components/announcements/AudiencePicker";
import { useToast } from "@/components/ui/toast";
import { EMPTY_FILTER } from "./api";
import { SOURCE_LABEL, TYPE_LABEL, normalizeDate } from "./labels";
import { adminName, useAdmins, useTenants } from "./useLookups";
import type { FeedbackFilter, FeedbackSource, FeedbackType } from "./types";

type Key =
  | "q"
  | "type"
  | "source"
  | "workspace"
  | "tier"
  | "group"
  | "assignee"
  | "attachments"
  | "rating"
  | "linear"
  | "issue"
  | "tag"
  | "since";

export type FilterToken = SmartFilterToken<Key>;

const YES_NO = ["yes", "no"];

// The filter is one chip per value; repeating a field (two Type chips) selects
// either. Ogen has no exclusions, so every field only says "is".
const FIELDS: SmartFilterField<Key>[] = [
  { key: "q", label: "Text", type: "text", operators: ["contains"], valuePlaceholder: "text, workspace, user or FB id" },
  { key: "type", label: "Type", type: "enum", operators: ["is"], options: Object.keys(TYPE_LABEL) },
  { key: "source", label: "Source", type: "enum", operators: ["is"], options: Object.keys(SOURCE_LABEL) },
  { key: "workspace", label: "Workspace", type: "enum", operators: ["is"], options: [] },
  { key: "tier", label: "Tier", type: "enum", operators: ["is"], options: [] },
  { key: "group", label: "Group", type: "enum", operators: ["is"], options: [] },
  { key: "assignee", label: "Assignee", type: "enum", operators: ["is"], options: [] },
  { key: "attachments", label: "Has attachments", type: "enum", operators: ["is"], options: YES_NO },
  { key: "rating", label: "Rating", type: "number", operators: ["at least"], valuePlaceholder: "1 to 5" },
  { key: "linear", label: "Has Linear issue", type: "enum", operators: ["is"], options: YES_NO },
  { key: "issue", label: "Linear issue", type: "text", operators: ["is"], valuePlaceholder: "e.g. CON-612" },
  { key: "tag", label: "Tag", type: "text", operators: ["is"], valuePlaceholder: "tag" },
  { key: "since", label: "Received", type: "text", operators: ["since"], valuePlaceholder: "a date, YYYY-MM-DD" },
];

const yesNo = (v: string): "" | "true" | "false" => (v === "yes" ? "true" : v === "no" ? "false" : "");

// tokensToFilter turns the chips into the API filter.
export function tokensToFilter(tokens: FilterToken[]): FeedbackFilter {
  const f: FeedbackFilter = { ...EMPTY_FILTER, types: [], sources: [], tiers: [], groups: [], tags: [] };
  for (const t of tokens) {
    const v = t.value.trim();
    if (!v) continue;
    switch (t.field) {
      case "q":
        f.q = v;
        break;
      case "type":
        f.types.push(v);
        break;
      case "source":
        f.sources.push(v);
        break;
      case "workspace":
        f.tenant = v;
        break;
      case "tier":
        f.tiers.push(v);
        break;
      case "group":
        f.groups.push(v);
        break;
      case "assignee":
        f.assignee = v;
        break;
      case "attachments":
        f.hasAttachments = yesNo(v);
        break;
      case "rating":
        f.ratingMin = v;
        break;
      case "linear":
        f.hasIssue = yesNo(v);
        break;
      case "issue":
        f.issueKey = v.toUpperCase();
        break;
      case "tag":
        f.tags.push(v.toLowerCase());
        break;
      case "since":
        f.since = normalizeDate(v);
        break;
    }
  }
  return f;
}

// filterToTokens is the reverse, for a filter read from the URL.
export function filterToTokens(f: FeedbackFilter): FilterToken[] {
  const out: FilterToken[] = [];
  const add = (field: Key, value: string, operator = "is") => {
    if (value) out.push({ field, operator, value });
  };
  add("q", f.q, "contains");
  f.types.forEach((v) => add("type", v));
  f.sources.forEach((v) => add("source", v));
  add("workspace", f.tenant);
  f.tiers.forEach((v) => add("tier", v));
  f.groups.forEach((v) => add("group", v));
  add("assignee", f.assignee);
  add("attachments", f.hasAttachments === "true" ? "yes" : f.hasAttachments === "false" ? "no" : "");
  add("rating", f.ratingMin, "at least");
  add("linear", f.hasIssue === "true" ? "yes" : f.hasIssue === "false" ? "no" : "");
  add("issue", f.issueKey);
  f.tags.forEach((v) => add("tag", v));
  add("since", f.since, "since");
  return out;
}

export function FeedbackFilterBar({
  tokens,
  onTokensChange,
  inputRef,
  hideWorkspace,
}: {
  tokens: FilterToken[];
  onTokensChange: (t: FilterToken[]) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  // The tenant page's tab is already scoped to one workspace.
  hideWorkspace?: boolean;
}) {
  const { tiers, groups } = useAudienceCatalog();
  const admins = useAdmins();
  const tenants = useTenants();
  const toast = useToast();

  const change = (next: FilterToken[]) => {
    const out: FilterToken[] = [];
    for (const t of next) {
      if (t.field !== "since") {
        out.push(t);
        continue;
      }
      const day = normalizeDate(t.value);
      if (!day) {
        toast("Received since takes a date like 2026-12-01.", { tone: "error" });
        return;
      }
      out.push({ ...t, value: day });
    }
    onTokensChange(out);
  };

  const fields = useMemo(() => {
    const tierName = new Map(tiers.map((t) => [t.id, t.name]));
    const groupName = new Map(groups.map((g) => [g.id, g.name]));
    const tenantName = new Map(tenants.map((t) => [t.id, t.name]));
    const assigneeLabel = (v: string) => (v === "none" ? "Unassigned" : adminName(admins, v));
    const label: Partial<Record<Key, (v: string) => string>> = {
      type: (v) => TYPE_LABEL[v as FeedbackType] ?? v,
      source: (v) => SOURCE_LABEL[v as FeedbackSource] ?? v,
      workspace: (v) => tenantName.get(v) ?? v,
      tier: (v) => tierName.get(v) ?? v,
      group: (v) => groupName.get(v) ?? v,
      assignee: assigneeLabel,
      attachments: (v) => (v === "yes" ? "Yes" : "No"),
      linear: (v) => (v === "yes" ? "Yes" : "No"),
    };
    const options: Partial<Record<Key, string[]>> = {
      workspace: tenants.map((t) => t.id),
      tier: tiers.map((t) => t.id),
      group: groups.map((g) => g.id),
      assignee: ["none", ...admins.map((a) => a.email)],
    };
    return FIELDS.filter((f) => !(hideWorkspace && f.key === "workspace")).map((f) => {
      const shown = label[f.key];
      return {
        ...f,
        ...(options[f.key] ? { options: options[f.key] } : {}),
        ...(shown ? { optionLabel: shown, displayValue: shown } : {}),
      };
    });
  }, [tiers, groups, tenants, admins, hideWorkspace]);

  return (
    <SmartFilterBar
      fields={fields}
      tokens={tokens}
      onTokensChange={change}
      inputRef={inputRef}
      emptyPlaceholder="Filter by type, workspace, tier, assignee, rating, tag… or search text, a user or FB id"
    />
  );
}
