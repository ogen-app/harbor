// Shapes of Harbor's /api/marketing (src/repository/ogenmarketing). Every
// contact, topic, list and segment lives in Ogen's MarketingAdminService.

export type ContactStatus = "subscribed" | "some_topics_off" | "unsubscribed" | "pending" | "blocked";
export type ContactSource = "account" | "import" | "manual";

// Condition is one filter or segment rule; marketing.proto lists the fields.
export interface Condition {
  field: string;
  op: string;
  values: string[];
}

export interface Rules {
  match: "all" | "any";
  conditions: Condition[];
}

export interface Consent {
  method: string;
  statement: string;
  at: string | null;
  by: string;
}

export interface ContactTopic {
  key: string;
  subscribed: boolean;
  // default (never chosen), user, link, operator or import.
  source: string;
  changedAt: string | null;
  changedBy: string;
}

export interface ContactWorkspace {
  tenantId: string;
  tenantName: string;
  userId: string;
  role: string;
  tierId: string;
  tierName: string;
  workspaceStatus: string;
  weeklyReport: boolean;
}

export interface Contact {
  id: string;
  email: string;
  name: string;
  accountId: string;
  source: ContactSource;
  status: ContactStatus;
  topics: ContactTopic[];
  consent: Consent | null;
  confirmedAt: string | null;
  createdAt: string;
  lastActiveAt: string | null;
  lastOpenedAt: string | null;
  workspaces: ContactWorkspace[];
}

export interface RecentEmail {
  id: string;
  templateId: string;
  status: string;
  opensCount: number;
  clicksCount: number;
  lastEventAt: string | null;
  createdAt: string;
}

export interface Suppression {
  id: string;
  email: string;
  // marketing (unsubscribed from everything) or all (bounce, complaint).
  scope: "marketing" | "all";
  reason: string;
  source: string;
  createdAt: string;
}

export interface Audience {
  id: string;
  name: string;
  kind: "list" | "segment";
  rules: Rules | null;
  // Set for a list synced from a tenant group.
  groupId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  memberCount: number;
}

export interface ContactDetail {
  contact: Contact;
  lists: Audience[];
  suppressions: Suppression[];
  recentEmails: RecentEmail[];
}

export interface TopicReach {
  key: string;
  reach: number;
}

export interface Topic {
  key: string;
  name: string;
  description: string;
  subscribeNew: boolean;
  position: number;
  createdAt: string;
  archivedAt: string | null;
  reach: number;
}

export interface ContactsResponse {
  available: boolean;
  error?: string;
  items: Contact[];
  nextPageToken: string;
  // First page only.
  total?: number;
  topics?: TopicReach[];
}

export interface CountResponse {
  available: boolean;
  error?: string;
  total: number;
  topics: TopicReach[];
}

export interface TopicsResponse {
  available: boolean;
  error?: string;
  items: Topic[];
}

export interface SuppressionsResponse {
  available: boolean;
  error?: string;
  items: Suppression[];
  nextPageToken: string;
}

export interface AudiencesResponse {
  available: boolean;
  error?: string;
  items: Audience[];
}

export interface Preview {
  count: number;
  workspaceCount: number;
  sample: Contact[];
  topics: TopicReach[];
}

export interface ImportMapping {
  emailColumn: number;
  // -1 for none.
  nameColumn: number;
}

export interface ImportPreparation {
  headers: string[];
  rowCount: number;
  sample: string[][];
  suggestedMapping: ImportMapping;
}

export interface ImportProblem {
  row: number;
  value: string;
  reason: string;
}

export interface ImportReview {
  newCount: number;
  existingCount: number;
  suppressedCount: number;
  invalidCount: number;
  problems: ImportProblem[];
}

export interface ImportCommit {
  mapping: ImportMapping;
  consent: { method: string; statement: string };
  topics: string[];
  listId: string;
  newListName: string;
  skipConfirmation: boolean;
}

export interface ImportResult {
  created: number;
  existing: number;
  suppressed: number;
  invalid: number;
  confirmationsSent: number;
  listId: string;
}
