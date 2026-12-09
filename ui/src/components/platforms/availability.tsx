"use client";

import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import type { CatalogEntry } from "@/components/tiers-groups/types";
import type { Platform } from "./types";

// The labels shown after a platform's name when a capability differs from what
// every platform had before capabilities existed (OAuth, stats on, no live
// edit), so existing rows show none.
export function capabilityChips(p: Platform): string[] {
  const c = p.capabilities;
  if (!c) return [];
  const chips: string[] = [];
  if (!c.analyticsSupported) chips.push("No stats");
  if (c.liveEditSupported) chips.push("Live edit");
  if (c.connectMode === "telegram_bot") chips.push("Bot connect");
  return chips;
}

export function CapabilityChips({ platform }: { platform: Platform }) {
  const chips = capabilityChips(platform);
  if (chips.length === 0) return null;
  // One row tall and wrapping, so a chip that doesn't fit drops out of view
  // whole instead of being cut mid-word; the title lists them all.
  return (
    <span
      title={chips.join(" · ")}
      className="flex h-5 min-w-0 flex-wrap gap-1 overflow-hidden"
    >
      {chips.map((c) => (
        <span
          key={c}
          className="inline-flex h-5 shrink-0 items-center rounded-full border border-border bg-secondary px-1.5 text-[11px] font-medium whitespace-nowrap text-secondary-foreground"
        >
          {c}
        </span>
      ))}
    </span>
  );
}

// A group id resolved against the catalog. An id the catalog doesn't have (the
// group was deleted, or the catalog couldn't load) keeps its id as the name.
export interface ResolvedGroup {
  id: string;
  name: string;
  color: string;
  known: boolean;
}

export function resolveGroups(
  ids: string[],
  groups: CatalogEntry[],
): ResolvedGroup[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  return ids.map((id) => {
    const g = byId.get(id);
    return g
      ? { id, name: g.name, color: g.color, known: true }
      : { id, name: id, color: "", known: false };
  });
}

function GroupDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="inline-block size-2 shrink-0 rounded-full border border-primary"
      style={{ backgroundColor: color || "var(--color-quinary)" }}
    />
  );
}

// AvailabilityCell is the table's "who can use it" summary. The allowlist only
// applies while the platform is enabled, so a disabled row shows a dash. One
// group shows by name; more collapse to a count with the names in a tooltip.
export function AvailabilityCell({
  platform,
  groups,
  catalogLoaded,
}: {
  platform: Platform;
  groups: CatalogEntry[];
  catalogLoaded: boolean;
}) {
  if (!platform.enabled) {
    return <span className="text-tertiary-foreground">—</span>;
  }
  const ids = platform.audience?.allowedGroupIds ?? [];
  if (ids.length === 0) {
    return (
      <span className="truncate text-secondary-foreground">All workspaces</span>
    );
  }
  const resolved = resolveGroups(ids, groups);
  const label = (g: ResolvedGroup) =>
    g.known ? g.name : catalogLoaded ? "Deleted group" : g.id;
  if (resolved.length === 1) {
    const g = resolved[0];
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-secondary-foreground">
        <GroupDot color={g.color} />
        <span className={g.known ? "truncate" : "truncate font-mono text-xs"}>
          {label(g)}
        </span>
      </span>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="flex w-fit min-w-0 cursor-default items-center gap-1.5 text-secondary-foreground underline decoration-quinary decoration-dotted underline-offset-4 outline-none focus-visible:inset-ring-[2px] focus-visible:inset-ring-ring"
        >
          <span className="flex shrink-0">
            {resolved.slice(0, 4).map((g, i) => (
              <span key={g.id} className={i > 0 ? "-ml-1" : undefined}>
                <GroupDot color={g.color} />
              </span>
            ))}
          </span>
          <span className="truncate">{resolved.length} groups</span>
        </button>
      </TooltipTrigger>
      <TooltipContent className="min-w-40 border-foreground bg-foreground text-left text-background">
        <p className="mb-1 text-[11px] font-semibold tracking-wide text-background/60 uppercase">
          Only these groups
        </p>
        <ul className="space-y-0.5">
          {resolved.map((g) => (
            <li key={g.id} className="flex items-center gap-1.5">
              <GroupDot color={g.color} />
              {label(g)}
            </li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}
