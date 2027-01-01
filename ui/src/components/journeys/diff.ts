import type { JourneyStep } from "./types";

// stepChanges says in words what a version changed against the one before,
// matching steps by uid (stable across versions): the Versions tab's "Steps
// changed". name gives a step's name for the sentences.
export function stepChanges(prev: JourneyStep[] | null, next: JourneyStep[], name: (s: JourneyStep) => string): string[] {
  if (!prev) return next.length ? [`First version: ${next.length} ${next.length === 1 ? "step" : "steps"}`] : ["First version"];
  const out: string[] = [];
  const before = new Map(prev.map((s, i) => [s.uid, { s, i }]));
  const after = new Set(next.map((s) => s.uid));

  next.forEach((s, i) => {
    const label = `Step ${i + 1} (${name(s)})`;
    const old = before.get(s.uid);
    if (!old) {
      out.push(`Added step ${i + 1} (${name(s)})`);
      return;
    }
    const o = old.s;
    if (o.templateKey !== s.templateKey) out.push(`${label}: email changed from ${o.templateKey}`);
    if (o.wait.days !== s.wait.days || o.wait.hours !== s.wait.hours) out.push(`${label}: wait ${waitText(o)} → ${waitText(s)}`);
    if (windowText(o) !== windowText(s)) out.push(`${label}: send window ${windowText(o)} → ${windowText(s)}`);
    if (o.topic !== s.topic) out.push(`${label}: topic ${o.topic || "none"} → ${s.topic || "none"}`);
    const oldRules = new Set(o.skip.map(ruleKey));
    const newRules = new Set(s.skip.map(ruleKey));
    const added = [...newRules].filter((r) => !oldRules.has(r)).length;
    const removed = [...oldRules].filter((r) => !newRules.has(r)).length;
    if (added) out.push(`${label}: ${added === 1 ? "a skip rule" : `${added} skip rules`} added`);
    if (removed) out.push(`${label}: ${removed === 1 ? "a skip rule" : `${removed} skip rules`} removed`);
  });

  prev.forEach((s, i) => {
    if (!after.has(s.uid)) out.push(`Removed step ${i + 1} (${name(s)})`);
  });

  // Order: the kept steps' relative order changed.
  const keptBefore = prev.filter((s) => after.has(s.uid)).map((s) => s.uid);
  const keptAfter = next.filter((s) => before.has(s.uid)).map((s) => s.uid);
  if (keptBefore.join() !== keptAfter.join()) out.push("Steps reordered");

  return out.length ? out : ["No step changes"];
}

function waitText(s: JourneyStep): string {
  const parts = [s.wait.days ? `${s.wait.days}d` : "", s.wait.hours ? `${s.wait.hours}h` : ""].filter(Boolean);
  return parts.join(" ") || "none";
}

function windowText(s: JourneyStep): string {
  return s.window ? `${s.window.from}–${s.window.to}` : "any time";
}

function ruleKey(r: { rule: string; params: string[] }): string {
  return `${r.rule}:${[...r.params].sort((a, b) => a.localeCompare(b)).join(",")}`;
}
