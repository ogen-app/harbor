import { CLOCK, templateProblem } from "./labels";
import type { EmailTemplate, JourneyStep } from "./types";

// The rules ogen's SaveJourneyVersion checks (usecase/journeys/edit.go),
// run in the editor so a step says what's wrong before saving. ogen stays
// the judge: its message, naming the step, is shown when a save is refused.

export const MAX_WAIT_DAYS = 90;
export const MAX_STEPS = 50;

export interface StepIssues {
  email?: string;
  wait?: string;
  window?: string;
  skip?: string;
  topic?: string;
}

export function stepIssues(s: JourneyStep, templates: Map<string, EmailTemplate>, activeTopics: Set<string>): StepIssues {
  const out: StepIssues = {};
  const t = templates.get(s.templateKey);
  if (!s.templateKey) out.email = "Pick an email.";
  else if (templates.size > 0 && !t) out.email = `There’s no template “${s.templateKey}”.`;
  else if (t) {
    const problem = templateProblem(t);
    if (problem) out.email = `This template ${problem}.`;
    else if (t.kind === "marketing" && !s.topic) out.topic = "This email is marketing mail: pick the topic it’s sent as.";
  }

  const { days, hours } = s.wait;
  if (!Number.isInteger(days) || !Number.isInteger(hours) || days < 0 || days > MAX_WAIT_DAYS || hours < 0 || hours > 23) {
    out.wait = `Wait 0 to ${MAX_WAIT_DAYS} days and 0 to 23 hours.`;
  }

  if (s.window) {
    const { from, to } = s.window;
    if (!CLOCK.test(from) || !CLOCK.test(to)) out.window = "Use HH:MM times, from 00:00 to 23:59.";
    else if (from === to) out.window = "The window needs different from and to times.";
  }

  if (s.skip.some((r) => r.rule === "billing_status_in" && r.params.length === 0)) out.skip = "Pick at least one billing status.";
  else if (new Set(s.skip.map((r) => r.rule)).size !== s.skip.length) out.skip = "Each condition can be used once.";

  if (s.topic && activeTopics.size > 0 && !activeTopics.has(s.topic)) out.topic = `The topic “${s.topic}” is archived or gone.`;
  return out;
}

export function hasIssues(i: StepIssues): boolean {
  return Object.values(i).some(Boolean);
}
