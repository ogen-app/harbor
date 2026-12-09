"use client";

import { HugeiconsIcon } from "@hugeicons/react";
import { Alert01Icon } from "@hugeicons/core-free-icons";
import { XIcon } from "@phosphor-icons/react";
import {
  ChipGroup,
  type AudienceCatalog,
} from "@/components/announcements/AudiencePicker";
import { Label } from "@/components/ui/label";
import { Loader } from "@/components/ui/loader";
import { cn } from "@/lib/utils";

export type AudienceMode = "all" | "groups";

// AudienceField is the platform's "who can use it" control: every workspace, or
// only the workspaces in the picked tenant groups (tiers don't apply). Ids the
// catalog doesn't have are groups deleted since they were added; they show as
// removable chips and block saving. While the catalog can't load the stored
// value is shown read-only and the save leaves it untouched.
export function AudienceField({
  catalog,
  mode,
  groupIds,
  onModeChange,
  onGroupIdsChange,
}: {
  catalog: AudienceCatalog;
  mode: AudienceMode;
  groupIds: string[];
  onModeChange: (next: AudienceMode) => void;
  onGroupIdsChange: (next: string[]) => void;
}) {
  const editable = !catalog.loading && catalog.available;
  const known = new Set(catalog.groups.map((g) => g.id));
  const deleted = editable ? groupIds.filter((id) => !known.has(id)) : [];

  const toggle = (id: string) =>
    onGroupIdsChange(
      groupIds.includes(id)
        ? groupIds.filter((x) => x !== id)
        : [...groupIds, id],
    );

  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <Label id="pf-audience-label">Who can use it</Label>
        <div
          role="radiogroup"
          aria-labelledby="pf-audience-label"
          className="grid grid-cols-2 gap-2"
        >
          <AudienceOption
            selected={mode === "all"}
            disabled={!editable}
            onSelect={() => onModeChange("all")}
            title="Every workspace"
            subtitle="Any workspace can connect and publish."
          />
          <AudienceOption
            selected={mode === "groups"}
            disabled={!editable}
            onSelect={() => onModeChange("groups")}
            title="Only these groups"
            subtitle="Workspaces in any group you pick."
          />
        </div>
      </div>

      {catalog.loading ? (
        <div className="flex items-center gap-2 text-xs text-tertiary-foreground">
          <Loader className="size-3.5 border-[1.5px]" />
          Loading groups…
        </div>
      ) : !catalog.available ? (
        <>
          <p className="text-xs text-destructive">
            The tenant-admin service is unavailable, so groups can’t be loaded.
            The current setting stays as it is and is kept when you save.
          </p>
          {mode === "groups" && (
            <div className="flex flex-wrap gap-2">
              {groupIds.map((id) => (
                <span
                  key={id}
                  className="rounded-full border border-border px-3 py-1 font-mono text-[11px] text-secondary-foreground"
                >
                  {id}
                </span>
              ))}
            </div>
          )}
        </>
      ) : (
        mode === "groups" && (
          <>
            <ChipGroup
              label="Groups"
              empty="No groups in the catalog. Create one in Tiers & groups."
              entries={catalog.groups}
              selected={groupIds}
              onToggle={toggle}
            />
            {deleted.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {deleted.map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() =>
                      onGroupIdsChange(groupIds.filter((x) => x !== id))
                    }
                    aria-label={`Remove deleted group ${id}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-destructive/50 px-3 py-1 text-xs font-medium text-destructive transition-colors hover:bg-destructive/5"
                  >
                    Deleted group
                    <span className="font-mono text-[11px]">{id}</span>
                    <XIcon className="size-3" weight="bold" />
                  </button>
                ))}
              </div>
            )}
            {groupIds.length === 0 ? (
              <Notice>Pick at least one group, or choose Every workspace.</Notice>
            ) : (
              deleted.length > 0 && (
                <Notice destructive>
                  A group in this list was deleted in Tiers &amp; groups.
                  Remove it to save.
                </Notice>
              )
            )}
          </>
        )
      )}

      <p className="text-xs text-tertiary-foreground">
        Applies only while Enabled is on. Posts already scheduled still publish
        if a workspace loses access.
      </p>
    </div>
  );
}

function AudienceOption({
  selected,
  disabled,
  onSelect,
  title,
  subtitle,
}: {
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
  title: string;
  subtitle: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex items-start gap-2.5 rounded-lg border bg-primary p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        selected
          ? "border-2 border-[#1c7ef6] p-[11px]"
          : "border-border hover:bg-secondary/30",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px]",
          selected ? "border-[#1c7ef6]" : "border-quinary",
        )}
      >
        {selected && <span className="size-2 rounded-full bg-[#1c7ef6]" />}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-foreground">
          {title}
        </span>
        <span className="mt-0.5 block text-xs text-tertiary-foreground">
          {subtitle}
        </span>
      </span>
    </button>
  );
}

function Notice({
  destructive,
  children,
}: {
  destructive?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-2 rounded-lg border px-3 py-2 text-xs",
        destructive
          ? "border-destructive/35 bg-destructive/5 text-destructive"
          : "border-amber-500/40 bg-amber-400/10 text-amber-700",
      )}
    >
      <HugeiconsIcon icon={Alert01Icon} className="mt-px size-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}
