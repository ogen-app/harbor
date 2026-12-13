// Mirrors of Harbor's /api/linear DTOs (src/linearsync, src/repository/harbor/
// linear.go, src/integration/linear). Keep them in sync with those files.

export interface LinearStatus {
  configured: boolean;
  connected: boolean;
  workspace: string;
  lastWebhookAt: string | null;
  lastReconcileAt: string | null;
  reconcileIssues: number;
  reconcileChanges: number;
  revokedAt: string | null;
  disconnectedAt: string | null;
  error?: string;
}

export interface LinearIssue {
  issueId: string;
  identifier: string;
  teamId: string;
  teamKey: string;
  title: string;
  url: string;
  stateId: string;
  stateName: string;
  stateType: string; // triage | backlog | unstarted | started | completed | canceled
  assigneeName: string;
  projectId: string;
  projectName: string;
  priority: number; // 0 none, 1 urgent, 2 high, 3 medium, 4 low
  cycleName: string;
  cycleEndsAt: string | null;
  duplicateOfId: string;
  linearUpdatedAt: string | null;
  syncedAt: string;
  deletedAt: string | null;
}

export interface LinearIssueEvent {
  id: string;
  issueId: string;
  field: string; // state | assignee | project | team | priority | duplicate | deleted
  from: string;
  to: string;
  actorName: string;
  at: string;
}

export interface Suggestion {
  kind: "review_done" | "canceled" | "move";
  target?: string;
  feedbackIds: string[];
}

export interface Counts {
  items: number;
  openItems: number;
  testers: number;
  workspaces: number;
}

export interface IssueRow {
  issue: LinearIssue;
  counts: Counts;
  suggestion: Suggestion | null;
}

export interface IssuesResponse {
  available: boolean;
  error?: string;
  items: IssueRow[];
}

export interface CardLink {
  issue: LinearIssue;
  counts: Counts;
  history: LinearIssueEvent[];
  suggestion: Suggestion | null;
  tracked: boolean;
  // Issues Linear marked duplicates of this one, whose items Harbor moved here.
  movedFrom: LinearIssue[];
}

export interface LinearCardData {
  status: LinearStatus;
  links: CardLink[];
  // false when Ogen can't be reached; links is then empty.
  available: boolean;
  error?: string;
}

export interface Picked<T> {
  connected: boolean;
  items: T[];
}

export interface Team {
  id: string;
  key: string;
  name: string;
}
export interface Project {
  id: string;
  name: string;
}
export interface Label {
  id: string;
  name: string;
  color: string;
}
export interface User {
  id: string;
  name: string;
  displayName: string;
}
export interface Cycle {
  id: string;
  number: number;
  name: string;
  endsAt: string | null;
}

export interface Draft {
  title: string;
  description: string;
  type: string;
  teamId: string;
  projectId: string;
  labelIds: string[];
  priority: number;
}

export interface SearchResult {
  issue: LinearIssue;
  linkedItems: number;
}

export interface LinearDefaults {
  teamId: string;
  projectId: string;
  labelIds: string[];
}

export interface LinearSettings {
  defaults: Record<string, LinearDefaults>;
  mapping: { unstarted: "auto" | "suggest"; started: "auto" | "suggest" };
  connection: Record<string, unknown>;
  updatedBy: string;
  updatedAt: string;
}
