import { describe, expect, it } from "vitest";
import { stepChanges } from "./diff";
import type { JourneyStep } from "./types";

const step = (uid: string, templateKey: string, extra: Partial<JourneyStep> = {}): JourneyStep => ({
  uid,
  templateKey,
  wait: { days: 0, hours: 0 },
  window: null,
  skip: [],
  topic: "",
  ...extra,
});

// The seeded onboarding journey, version 1.
const v1 = [
  step("s-welcome", "welcome"),
  step("s-day2", "drip_day2", { wait: { days: 2, hours: 0 }, topic: "tips_onboarding" }),
  step("s-day5", "drip_day5", { wait: { days: 3, hours: 0 }, topic: "tips_onboarding" }),
  step("s-day7", "drip_day7", { wait: { days: 2, hours: 0 }, topic: "tips_onboarding" }),
];
const name = (s: JourneyStep) => s.templateKey;

describe("stepChanges", () => {
  it("describes the first version", () => {
    expect(stepChanges(null, v1, name)).toEqual(["First version: 4 steps"]);
  });

  it("names a skip rule and a wait changed on a step", () => {
    const v2 = v1.map((s) =>
      s.uid === "s-day2" ? { ...s, skip: [{ rule: "has_connected_account", params: [] }], wait: { days: 2, hours: 6 } } : s,
    );
    expect(stepChanges(v1, v2, name)).toEqual(["Step 2 (drip_day2): wait 2d → 2d 6h", "Step 2 (drip_day2): a skip rule added"]);
  });

  it("names added, removed and reordered steps", () => {
    const v2 = [v1[0], v1[2], v1[1], step("s-new", "trial_tips", { topic: "tips_onboarding" })];
    expect(stepChanges(v1, v2, name)).toEqual(["Added step 4 (trial_tips)", "Removed step 4 (drip_day7)", "Steps reordered"]);
  });

  it("names a window, topic and email change", () => {
    const v2 = v1.map((s) => (s.uid === "s-day5" ? { ...s, templateKey: "plan_campaign", window: { from: "09:00", to: "17:00" }, topic: "" } : s));
    expect(stepChanges(v1, v2, name)).toEqual([
      "Step 3 (plan_campaign): email changed from drip_day5",
      "Step 3 (plan_campaign): send window any time → 09:00–17:00",
      "Step 3 (plan_campaign): topic tips_onboarding → none",
    ]);
  });

  it("says when nothing in the steps changed", () => {
    expect(stepChanges(v1, v1.map((s) => ({ ...s })), name)).toEqual(["No step changes"]);
  });

  it("treats billing statuses in another order as the same rule", () => {
    const a = [step("s", "x", { skip: [{ rule: "billing_status_in", params: ["active", "on_trial"] }] })];
    const b = [step("s", "x", { skip: [{ rule: "billing_status_in", params: ["on_trial", "active"] }] })];
    expect(stepChanges(a, b, name)).toEqual(["No step changes"]);
  });
});
