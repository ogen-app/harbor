// Mirrors of Harbor's /api/feedback DTOs (src/repository/ogenfeedback and
// src/handlers/feedback.go). Written by hand like the other pages' types; keep
// them in sync with those files.

export type FeedbackStatus =
  | "new"
  | "in_review"
  | "backlog"
  | "in_development"
  | "done"
  | "rejected"
  | "duplicate";

export type FeedbackType = "bug" | "idea" | "question" | "praise";

export type FeedbackSource = "form" | "prompt" | "assistant";

export type RejectReason = "wont_do" | "works_as_intended" | "cannot_reproduce" | "out_of_scope";

export type FeedbackSort = "received_asc" | "received_desc" | "updated_desc";

export interface Group {
  id: string;
  name: string;
}

export interface Workspace {
  tenantId: string;
  name: string;
  slug: string;
  tierId: string;
  tierName: string;
  groups: Group[];
}

export interface Tester {
  userId: string;
  accountId: string;
  name: string;
  email: string;
  role: string; // owner | member; "" when removed
  removed: boolean;
}

export interface IssueLink {
  provider: string;
  issueId: string;
  key: string;
  url: string;
  title: string;
  stateType: string;
  stateName: string;
  syncedAt: string | null;
}

export interface FeedbackSummary {
  id: string;
  number: number;
  displayId: string;
  type: FeedbackType;
  source: FeedbackSource;
  title: string;
  status: FeedbackStatus;
  rating: number; // 1-5, 0 = none
  hasAttachments: boolean;
  tester: Tester;
  workspace: Workspace;
  assigneeEmail: string; // "" = unassigned
  issueLinks: IssueLink[];
  tags: string[];
  mergedIntoId: string;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export interface Attachment {
  id: string;
  kind: "image" | "video" | "file";
  name: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  purged: boolean;
  createdAt: string;
  purgedAt: string | null;
}

export interface Feedback {
  summary: FeedbackSummary;
  message: string;
  details: Record<string, unknown>;
  context: Record<string, unknown>;
  promptKey: string;
  assistantMessageId: string;
  attachments: Attachment[];
  testerSeenAt: string | null;
  firstReplyAt: string | null;
}

export interface Actor {
  kind: string; // admin | linear | system
  email: string;
  name: string;
}

export interface Message {
  id: string;
  feedbackId: string;
  body: string;
  internal: boolean;
  authorEmail: string;
  authorName: string;
  authorLabel: string;
  createdAt: string;
  editedAt: string | null;
}

export interface FeedbackEvent {
  id: string;
  kind: string; // status | assigned | tagged | issue_linked | issue_unlinked | message_edited
  fromStatus: string;
  toStatus: string;
  reason: string;
  actor: Actor;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface TimelineEntry {
  message?: Message;
  event?: FeedbackEvent;
}

export interface Reporter {
  tester: Tester;
  workspace: Workspace;
  feedbackCount: number;
  openCount: number;
}

export interface FeedbackDetail {
  feedback: Feedback;
  timeline: TimelineEntry[];
  duplicates: FeedbackSummary[];
  duplicateOf: FeedbackSummary | null;
  reporter: Reporter;
}

export interface ListResponse {
  available: boolean;
  error?: string;
  items: FeedbackSummary[];
  nextPageToken: string;
}

export interface CountsResponse {
  available: boolean;
  error?: string;
  counts: Record<string, number>;
  total: number;
}

export interface Skipped {
  id: string;
  reason: string; // not_found | skipped_manual_override
}

export interface BulkResult {
  updated: FeedbackSummary[];
  skipped: Skipped[];
  root?: FeedbackSummary;
}

export interface MessageResult {
  message: Message;
  feedback: FeedbackSummary;
}

export interface Count {
  key: string;
  count: number;
}

export interface Week {
  weekStart: string;
  counts: Record<string, number>;
}

export interface WorkspaceCount {
  tenantId: string;
  name: string;
  count: number;
  byType: Record<string, number>;
  avgRating: number;
}

export interface IssueCount {
  key: string;
  title: string;
  url: string;
  stateType: string;
  testers: number;
  openItems: number;
}

export interface Insights {
  open: number;
  new: number;
  received: number;
  receivedPrevious: number;
  closed: number;
  closedWithReply: number;
  medianFirstReplySeconds: number;
  avgRating: number;
  ratingCount: number;
  byGroup: Count[];
  weekly: Week[];
  bySource: Count[];
  topTags: Count[];
  rejectReasons: Count[];
  topWorkspaces: WorkspaceCount[];
  topIssues: IssueCount[];
}

export interface InsightsResponse {
  available: boolean;
  error?: string;
  insights: Insights | null;
}

export interface FeedbackSettings {
  prompts: Record<string, boolean>;
  assistantThumbs: boolean;
  attachmentRetentionDays: number;
  signAs: string;
  updatedAt: string | null;
}

export interface AttachmentURL {
  url: string;
  expiresAt: string | null;
}

export interface ReplyTemplate {
  id: string;
  title: string;
  body: string;
  position: number;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Admin {
  email: string;
  name: string;
}

export interface FeedbackLinks {
  ogenAppUrl: string;
  sentryOrgUrl: string;
}

// The inbox filter, as the URL and the API query carry it.
export interface FeedbackFilter {
  types: string[];
  sources: string[];
  tenant: string;
  tiers: string[];
  groups: string[];
  assignee: string; // an email, "none", or ""
  hasIssue: "" | "true" | "false";
  issueKey: string;
  hasAttachments: "" | "true" | "false";
  ratingMin: string;
  tags: string[];
  q: string;
  // Received on or after this day, YYYY-MM-DD.
  since: string;
}
