// The email's own look and vocabulary, as ogen's broadcast renderer
// (src/infra/email/broadcast) draws and validates it. The editor shows the
// email in these colours so what's written looks like what's sent.

export const EMAIL = {
  ink: "#151515",
  body: "#57534d",
  muted: "#8b857c",
  rule: "#e0deda",
  wash: "#f2f1ef",
  paper: "#fffffe",
} as const;

// TEXT_COLORS is the brand palette text may use. ogen refuses any other
// colour; "default" is the block's own.
export const TEXT_COLORS = [
  { key: "default", label: "Default", hex: "" },
  { key: "ink", label: "Ink", hex: EMAIL.ink },
  { key: "body", label: "Body", hex: EMAIL.body },
  { key: "muted", label: "Muted", hex: EMAIL.muted },
] as const;

export type TextColor = (typeof TEXT_COLORS)[number]["key"];

// FIELDS are the personal fields ogen fills for each contact. An empty value
// shows the fallback.
export const FIELDS = [
  { name: "first_name", label: "First name", hint: "the first word of their name", fallback: "there" },
  { name: "workspace_name", label: "Workspace name", hint: "if several: the first", fallback: "your workspace" },
  { name: "plan", label: "Plan", hint: "Free · Pro · Business", fallback: "" },
  { name: "signup_date", label: "Signup date", hint: "e.g. 14 Oct 2026", fallback: "" },
] as const;

export type FieldName = (typeof FIELDS)[number]["name"];

export function fieldLabel(name: string): string {
  return FIELDS.find((f) => f.name === name)?.label ?? name;
}

// Image widths in the 600 px email: ogen draws small at 200, medium at 320
// and full at the 486 px content width.
export const IMAGE_WIDTH_PX = { small: 200, medium: 320, full: 486 } as const;

// GMAIL_CLIP_BYTES is where Gmail cuts an email off; WARN_BYTES is where
// Harbor starts warning.
export const GMAIL_CLIP_BYTES = 102 * 1024;
export const WARN_BYTES = 90 * 1024;

// isHttpsURL is ogen's rule for an image address.
export function isHttpsURL(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !!u.host;
  } catch {
    return false;
  }
}

// isLink is ogen's rule for a link: https, http (with a host) or mailto.
export function isLink(v: string): boolean {
  try {
    const u = new URL(v);
    if (u.protocol === "mailto:") return true;
    return (u.protocol === "https:" || u.protocol === "http:") && !!u.host;
  } catch {
    return false;
  }
}
