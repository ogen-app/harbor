import { describe, expect, it } from "vitest";
import type { EmailTemplate, JourneyStep } from "./types";
import { hasIssues, stepIssues } from "./validate";

const templates = new Map<string, EmailTemplate>([
  ["welcome", { key: "welcome", subject: "Welcome to Ogen", kind: "transactional", variables: { Name: "", AppURL: "" } }],
  ["drip_day2", { key: "drip_day2", subject: "Connect your first account", kind: "marketing", variables: { Name: "", UnsubscribeURL: "" } }],
  ["invite", { key: "invite", subject: "You're invited", kind: "transactional", variables: { InviteURL: "", Name: "" } }],
]);
const topics = new Set(["tips_onboarding", "product_updates"]);

const step = (extra: Partial<JourneyStep>): JourneyStep => ({
  uid: "s",
  templateKey: "welcome",
  wait: { days: 0, hours: 0 },
  window: null,
  skip: [],
  topic: "",
  ...extra,
});

describe("stepIssues", () => {
  it("passes the seeded onboarding steps", () => {
    expect(hasIssues(stepIssues(step({}), templates, topics))).toBe(false);
    expect(hasIssues(stepIssues(step({ templateKey: "drip_day2", topic: "tips_onboarding", wait: { days: 2, hours: 0 } }), templates, topics))).toBe(false);
  });

  it("asks for a topic on marketing mail, as ogen does", () => {
    expect(stepIssues(step({ templateKey: "drip_day2" }), templates, topics).topic).toMatch(/marketing mail/);
  });

  it("refuses a template that needs a variable a step can't fill", () => {
    expect(stepIssues(step({ templateKey: "invite" }), templates, topics).email).toMatch(/InviteURL/);
  });

  it("checks waits, windows and rules", () => {
    expect(stepIssues(step({ wait: { days: 91, hours: 0 } }), templates, topics).wait).toBeTruthy();
    expect(stepIssues(step({ wait: { days: 0, hours: 24 } }), templates, topics).wait).toBeTruthy();
    expect(stepIssues(step({ window: { from: "9:00", to: "17:00" } }), templates, topics).window).toMatch(/HH:MM/);
    expect(stepIssues(step({ window: { from: "09:00", to: "09:00" } }), templates, topics).window).toMatch(/different/);
    expect(stepIssues(step({ window: { from: "22:00", to: "06:00" } }), templates, topics).window).toBeUndefined();
    expect(stepIssues(step({ skip: [{ rule: "billing_status_in", params: [] }] }), templates, topics).skip).toBeTruthy();
    expect(
      stepIssues(step({ skip: [{ rule: "has_campaign", params: [] }, { rule: "has_campaign", params: [] }] }), templates, topics).skip,
    ).toBeTruthy();
  });

  it("flags an archived topic and a missing email", () => {
    expect(stepIssues(step({ topic: "old_offers" }), templates, topics).topic).toMatch(/archived/);
    expect(stepIssues(step({ templateKey: "" }), templates, topics).email).toBe("Pick an email.");
  });
});
