// Shapes of Harbor's /api/marketing/journeys routes (src/handlers/
// marketing_journeys.go), which mirror email.v1's journeys.proto.

export type JourneyStatus = "draft" | "live" | "paused" | "archived";
export type PersonState = "waiting" | "sent" | "skipped" | "left" | "failed";

export interface JourneyWait {
  days: number;
  hours: number;
}

// JourneyWindow is "HH:MM" from and to, in UTC.
export interface JourneyWindow {
  from: string;
  to: string;
}

export interface JourneyRule {
  rule: string;
  params: string[];
}

export interface JourneyStep {
  // Stable across versions; empty on save for a new step.
  uid: string;
  templateKey: string;
  wait: JourneyWait;
  window: JourneyWindow | null;
  skip: JourneyRule[];
  // Empty makes the step transactional.
  topic: string;
}

export interface JourneyStats {
  waiting: number;
  sent: number;
  skipped: number;
  left: number;
  failed: number;
  opened: number;
  clicked: number;
}

export interface Journey {
  id: string;
  key: string;
  name: string;
  description: string;
  trigger: string;
  status: JourneyStatus;
  currentVersion: number;
  steps: JourneyStep[];
  stats: JourneyStats;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface JourneyDetail {
  journey: Journey;
  stepStats: { uid: string; stats: JourneyStats }[];
}

export interface JourneyVersion {
  version: number;
  createdAt: string;
  createdBy: string;
  steps: JourneyStep[];
}

export interface JourneyPerson {
  userId: string;
  email: string;
  name: string;
  tenantId: string;
  tenantName: string;
  state: PersonState;
  stepUid: string;
  templateKey: string;
  at: string;
}

export interface Page<T> {
  available: boolean;
  error?: string;
  items: T[];
  nextPageToken: string;
}

// EmailTemplate is the part of GET /api/email-templates the step picker uses.
export interface EmailTemplate {
  key: string;
  subject: string;
  kind: string;
  variables: Record<string, string> | null;
}
