// Shapes of Harbor's /api/marketing broadcast routes (src/handlers/
// marketing_broadcasts.go), which mirror email.v1's MarketingAdminService.

import type { EmailDetail, EmailSummary } from "@/components/tenants/emailTypes";

export type BroadcastStatus = "draft" | "scheduled" | "sending" | "sent" | "stopped";

// A Block is one BlockNote block as ogen stores it: the document is an array
// of them.
export interface Block {
  id?: string;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: Block[];
}

export interface BroadcastTotals {
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  notSent: number;
}

export interface Broadcast {
  id: string;
  name: string;
  label: string;
  subject: string;
  previewText: string;
  fromName: string;
  from: string;
  replyTo: string;
  topic: string;
  audienceId: string;
  // Absent on list rows.
  content?: Block[];
  contentVersion: number;
  releaseNumber: number;
  status: BroadcastStatus;
  scheduledAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  totals: BroadcastTotals;
}

// BroadcastInput is every editable field of a draft.
export interface BroadcastInput {
  name: string;
  label: string;
  subject: string;
  previewText: string;
  fromName: string;
  replyTo: string;
  topic: string;
  audienceId: string;
  content: Block[];
}

export interface Page<T> {
  available: boolean;
  error?: string;
  items: T[];
  nextPageToken: string;
}

export type Unavailable = { available: false; error?: string };
export type Record_<T> = ({ available: true } & T) | Unavailable;

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
  sizeBytes: number;
}

export type CheckLevel = "ok" | "warning" | "error";

export interface BroadcastCheck {
  key: string;
  level: CheckLevel;
  message: string;
  blockId: string;
}

export interface BroadcastReach {
  total: number;
  reachable: number;
  suppressed: number;
  unconfirmed: number;
  topicOff: number;
}

export interface BroadcastReview {
  checks: BroadcastCheck[];
  reach: BroadcastReach;
  sizeBytes: number;
}

export interface ScheduleResult {
  broadcast: Broadcast;
  checks: BroadcastCheck[];
}

export interface BroadcastFunnel {
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  deliveredRate: number;
  openRate: number;
  clickRate: number;
}

export interface BroadcastProblems {
  unsubscribed: number;
  bounced: number;
  complained: number;
  unsubscribeRate: number;
  bounceRate: number;
  complaintRate: number;
}

export interface BroadcastNotSent {
  topicOff: number;
  suppressed: number;
  unconfirmed: number;
  stopped: number;
  failed: number;
}

export interface OpenBucket {
  start: string;
  opens: number;
}

export interface LinkClicks {
  url: string;
  label: string;
  clicks: number;
  rate: number;
}

export interface TierRow {
  tierId: string;
  tierName: string;
  sent: number;
  opened: number;
  clicked: number;
  unsubscribed: number;
}

export interface BroadcastComparison {
  broadcastId: string;
  name: string;
  startedAt: string | null;
  funnel: BroadcastFunnel;
  problems: BroadcastProblems;
}

export interface BroadcastReport {
  broadcast: Broadcast;
  funnel: BroadcastFunnel;
  problems: BroadcastProblems;
  notSent: BroadcastNotSent;
  opens: OpenBucket[];
  links: LinkClicks[];
  tiers: TierRow[];
  previous: BroadcastComparison | null;
}

export interface Recipient extends EmailSummary {
  contactId: string;
  contactName: string;
}

export interface SentEmail extends EmailSummary {
  source: string;
  broadcastId: string;
  broadcastName: string;
  subject: string;
  contactId: string;
  contactName: string;
  workspaceName: string;
}

export type SentEmailDetail = EmailDetail;

export interface EmailImage {
  id: string;
  url: string;
  width: number;
  height: number;
  bytes: number;
  contentType: string;
  alt: string;
  uploadedBy: string;
  createdAt: string;
}

export interface SavedBlock {
  id: string;
  name: string;
  description: string;
  blocks: Block[];
  usedIn: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SavedBlockInput {
  name: string;
  description: string;
  blocks: Block[];
}

export interface Release {
  number: number;
  title: string;
  summary: string;
  date: string;
  coverUrl: string;
  highlights: number;
  fixes: number;
  broadcastId: string;
}

export interface SentFilter {
  source?: string;
  broadcast?: string;
  topic?: string;
  status?: string[];
  from?: string;
  to?: string;
  recipient?: string;
}
