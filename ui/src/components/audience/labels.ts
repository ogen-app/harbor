import { billingStatusLabel } from "@/components/billing/format";
import type { Audience, Condition, ContactSource, ContactStatus, Rules, Topic } from "./types";

// Words and helpers the Audience tabs share.

export const STATUS_LABEL: Record<ContactStatus, string> = {
  subscribed: "Subscribed",
  some_topics_off: "Some topics off",
  unsubscribed: "Unsubscribed",
  pending: "Pending",
  blocked: "Blocked",
};

export const STATUS_HINT: Record<ContactStatus, string> = {
  subscribed: "Gets every topic that’s on by default.",
  some_topics_off: "Turned at least one topic off.",
  unsubscribed: "Unsubscribed from all marketing email.",
  pending: "Imported, waiting to confirm. Gets no marketing email until they do.",
  blocked: "A bounce or complaint: gets no email at all, transactional included.",
};

export const STATUS_TONE: Record<ContactStatus, string> = {
  subscribed: "bg-emerald-500/15 text-emerald-800",
  some_topics_off: "bg-amber-500/15 text-amber-800",
  unsubscribed: "bg-neutral-400/20 text-secondary-foreground",
  pending: "bg-sky-500/15 text-sky-800",
  blocked: "bg-red-500/12 text-red-800",
};

export const STATUSES = Object.keys(STATUS_LABEL) as ContactStatus[];

export const SOURCE_LABEL: Record<ContactSource, string> = {
  account: "Ogen account",
  import: "Import",
  manual: "Added by hand",
};

export const ROLE_LABEL: Record<string, string> = { owner: "Owner", member: "Member" };

export const WORKSPACE_STATUS_LABEL: Record<string, string> = {
  active: "Active",
  suspended: "Suspended",
  deleted: "Deleted",
};

// The billing statuses a workspace can have, as the tenant list shows them.
export const BILLING_STATUSES = [
  "active",
  "on_trial",
  "past_due",
  "unpaid",
  "paused",
  "cancelled",
  "expired",
  "awaiting_checkout",
  "complimentary",
  "not_required",
];

export const CONSENT_METHOD_LABEL: Record<string, string> = {
  form: "Signed up on a form",
  event: "Signed up at an event (form or badge scan)",
  purchase: "Bought from us",
  other: "Another way",
};

export const SUPPRESSION_REASON_LABEL: Record<string, string> = {
  bounce: "Hard bounce",
  complaint: "Complaint",
  unsubscribe: "Unsubscribed",
  manual: "Added by an operator",
};

export const SUPPRESSION_SOURCE_LABEL: Record<string, string> = {
  webhook: "Resend webhook",
  user: "The person",
  ops: "An operator",
};

// ── Fields ───────────────────────────────────────────────────────────────────
// One table for the Contacts filter bar and the segment builder. A set field
// matches any of its values; a date field takes a day count. segment says
// whether a segment rule may use it (Status, Topic and Last opened are
// filter-only, and the name or email search is the bar's own).

export type FieldKey =
  | "name"
  | "status"
  | "topic"
  | "source"
  | "tier"
  | "group"
  | "role"
  | "workspace_status"
  | "billing_status"
  | "list"
  | "added"
  | "last_active"
  | "last_opened";

export interface FieldDef {
  key: FieldKey;
  label: string;
  kind: "query" | "set" | "date";
  segment: boolean;
  // The bar's words for "is" and "is_not".
  is?: string;
  isNot?: string;
}

export const FIELDS: FieldDef[] = [
  { key: "name", label: "Name or email", kind: "query", segment: false },
  { key: "status", label: "Status", kind: "set", segment: false, is: "is", isNot: "is not" },
  { key: "topic", label: "Topic", kind: "set", segment: false, is: "subscribed to", isNot: "not subscribed to" },
  { key: "source", label: "Source", kind: "set", segment: true, is: "is", isNot: "is not" },
  { key: "tier", label: "Tier", kind: "set", segment: true, is: "is", isNot: "is not" },
  { key: "group", label: "Group", kind: "set", segment: true, is: "includes", isNot: "excludes" },
  { key: "role", label: "Role", kind: "set", segment: true, is: "is", isNot: "is not" },
  { key: "workspace_status", label: "Workspace status", kind: "set", segment: true, is: "is", isNot: "is not" },
  { key: "billing_status", label: "Billing status", kind: "set", segment: true, is: "is", isNot: "is not" },
  { key: "list", label: "List", kind: "set", segment: true, is: "includes", isNot: "excludes" },
  { key: "added", label: "Added", kind: "date", segment: true },
  { key: "last_active", label: "Last active", kind: "date", segment: true },
  { key: "last_opened", label: "Last opened", kind: "date", segment: false },
];

export const FIELD_BY_KEY = new Map(FIELDS.map((f) => [f.key, f]));

export const SEGMENT_FIELDS = FIELDS.filter((f) => f.segment);

// Workspace fields read as "workspace tier" in a rule sentence.
export const RULE_LABEL: Partial<Record<FieldKey, string>> = {
  tier: "Workspace tier",
  group: "Tenant group",
};

export const DATE_OPS: { op: string; label: string; never?: boolean }[] = [
  { op: "within_days", label: "within the last" },
  { op: "more_than_days_ago", label: "more than" },
  { op: "never", label: "never", never: true },
];

// Catalog is the live data the enum options come from.
export interface Catalog {
  topics: Topic[];
  tiers: { id: string; name: string }[];
  groups: { id: string; name: string }[];
  lists: Audience[];
}

export interface Option {
  value: string;
  label: string;
}

// fieldOptions lists a set field's values with their labels.
export function fieldOptions(field: FieldKey, c: Catalog): Option[] {
  const pairs = (rec: Record<string, string>) => Object.entries(rec).map(([value, label]) => ({ value, label }));
  switch (field) {
    case "status":
      return STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }));
    case "topic":
      return c.topics.filter((t) => !t.archivedAt).map((t) => ({ value: t.key, label: t.name }));
    case "source":
      return pairs(SOURCE_LABEL);
    case "tier":
      return c.tiers.map((t) => ({ value: t.id, label: t.name }));
    case "group":
      return c.groups.map((g) => ({ value: g.id, label: g.name }));
    case "role":
      return pairs(ROLE_LABEL);
    case "workspace_status":
      return pairs(WORKSPACE_STATUS_LABEL);
    case "billing_status":
      return BILLING_STATUSES.map((s) => ({ value: s, label: billingStatusLabel(s) }));
    case "list":
      return c.lists.filter((l) => l.kind === "list").map((l) => ({ value: l.id, label: l.name }));
    default:
      return [];
  }
}

export function valueLabel(field: FieldKey, value: string, c: Catalog): string {
  return fieldOptions(field, c).find((o) => o.value === value)?.label ?? value;
}

// ── Sentences ────────────────────────────────────────────────────────────────

function joinOr(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
}

// conditionText reads one rule as a phrase, e.g. "Tier is Pro or Business".
export function conditionText(cond: Condition, c: Catalog): string {
  const def = FIELD_BY_KEY.get(cond.field as FieldKey);
  const label = def?.label ?? cond.field;
  if (def?.kind === "date") {
    const n = cond.values[0] ?? "";
    switch (cond.op) {
      case "within_days":
        return `${label} in the last ${n} days`;
      case "more_than_days_ago":
        return `${label} more than ${n} days ago`;
      case "after":
        return `${label} after ${n}`;
      case "before":
        return `${label} before ${n}`;
      case "never":
        return `${label}: never`;
    }
  }
  const values = joinOr(cond.values.map((v) => valueLabel(cond.field as FieldKey, v, c)));
  const verb = cond.op === "is_not" ? (def?.isNot ?? "is not") : (def?.is ?? "is");
  return `${label} ${verb} ${values}`;
}

// rulesText summarises a segment, e.g. "Tier is Pro · owner · active in the
// last 30 days".
export function rulesText(rules: Rules | null, c: Catalog): string {
  if (!rules || rules.conditions.length === 0) return "Every contact";
  const parts = rules.conditions.map((cond) => conditionText(cond, c));
  return parts.join(rules.match === "any" ? " · or " : " · ");
}

// ── Formatting ───────────────────────────────────────────────────────────────

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function fmtShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-GB", sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
}

export function fmtCount(n: number): string {
  return n.toLocaleString("en-US");
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${fmtCount(n)} ${n === 1 ? one : many}`;
}

// humanize turns a template id such as "drip_day2" into "Drip day2".
export function humanize(s: string): string {
  const t = s.replace(/[_-]+/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : s;
}

// topicKey proposes a key from a topic's name: lowercase letters, digits and
// underscores, starting with a letter, at most 40 characters.
export function topicKey(name: string): string {
  const words = name
    .toLowerCase()
    .normalize("NFKD")
    .split(/[^a-z0-9]/)
    .filter(Boolean);
  const k = words.join("_");
  const start = k.search(/[a-z]/);
  if (start < 0) return "";
  let key = k.slice(start, start + 40);
  while (key.endsWith("_")) key = key.slice(0, -1);
  return key;
}

// csvCell quotes a value for a CSV file (RFC 4180). Names and addresses come
// from imports and signups, so a value a spreadsheet would read as a formula
// (=, +, -, @, tab or CR first) is prefixed with ' to stay text.
export function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function downloadCSV(filename: string, rows: string[][]) {
  const text = rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
