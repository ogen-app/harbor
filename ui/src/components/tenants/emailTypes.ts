// Shapes of an email as src/repository/ogenemail serves it: the tenant Emails
// tab and the Sent log both show them.

export interface EmailSummary {
  id: string;
  tenantId: string;
  toEmail: string;
  templateId: string;
  kind: string; // transactional | marketing
  status: string;
  lastEvent: string;
  lastEventAt: string | null;
  opensCount: number;
  clicksCount: number;
  error: string;
  createdAt: string;
}

export interface EmailEvent {
  type: string;
  occurredAt: string;
}

// EmailSummary fields are flattened inline on the detail (the Go handler embeds
// the summary), so EmailDetail extends it.
export interface EmailDetail extends EmailSummary {
  bodyAvailable: boolean;
  subject: string;
  html: string;
  text: string;
  from: string;
  replyTo: string;
  cc: string[];
  bcc: string[];
  events: EmailEvent[];
}
