"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Loader } from "@/components/ui/loader";
import {
  DotsSixVerticalIcon,
  NotePencilIcon,
  TrashIcon,
  SlidersHorizontalIcon,
} from "@phosphor-icons/react";
import { HugeiconsIcon } from "@hugeicons/react";
import { MoreVerticalSquare02Icon } from "@hugeicons/core-free-icons";
import { cn } from "@/lib/utils";
import { PlatformIcon } from "./PlatformIcon";
import { PlatformDialog } from "./PlatformDialog";
import { GlobalLimitsDialog } from "./GlobalLimitsDialog";
import { AvailabilityCell, CapabilityChips } from "./availability";
import { useAudienceCatalog } from "@/components/announcements/AudiencePicker";
import type { CatalogEntry } from "@/components/tiers-groups/types";
import type { Platform, PlatformsListResponse } from "./types";

// Shared grid template so the header and every row align — columns:
// platform · slug · post types · accounts · scheduled · availability · status ·
// actions.
// The Platform column is the first track so it sits flush-left under the "All
// platforms" header (matching the /tenants table); the drag handle is not a
// column — it's an on-hover affordance floated into the row's left gutter.
// Tracks are minmax(0,fr) so they always fit the card (no overflow) and text
// truncates instead of colliding; numeric columns are right-aligned.
const GRID =
  "grid grid-cols-[minmax(0,3.2fr)_minmax(0,0.9fr)_minmax(0,0.8fr)_minmax(0,0.8fr)_minmax(0,0.8fr)_minmax(0,1.3fr)_minmax(0,1.1fr)_2.75rem] items-center gap-3";

function bySortOrder(a: Platform, b: Platform): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return a.name.localeCompare(b.name);
}

function postTypeCount(p: Platform): number {
  return Object.keys(p.postTypes ?? {}).length;
}

// PlatformsTab is the social-platform catalog manager, styled to match the
// /secrets + /tenants "All X" table. It fetches include_disabled=true so
// disabled platforms show (muted) and are managed like the rest. Supports
// edit (whole-resource form — enable/disable happens there too), delete (with
// force), the global-limits panel, and drag-to-reorder (persisted as sort_order
// via whole-resource updates). All state is Ogen's, via /api/platforms.
export function PlatformsTab() {
  const [data, setData] = useState<PlatformsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogPlatform, setDialogPlatform] = useState<Platform | undefined>(
    undefined,
  );
  const [limitsOpen, setLimitsOpen] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Platform | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteBlocked, setDeleteBlocked] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  const [toast, setToast] = useState<string | null>(null);

  // The tenant group catalog names the groups in each platform's allowlist,
  // here and in the edit drawer.
  const catalog = useAudienceCatalog();

  const reload = useCallback((signal?: AbortSignal) => {
    return fetch("/api/platforms", { signal })
      .then((r) => {
        if (!r.ok) throw new Error(`Request failed (${r.status})`);
        return r.json() as Promise<PlatformsListResponse>;
      })
      .then((json) => {
        setData(json);
        setLoadError(null);
      })
      .catch((e: unknown) => {
        if (signal?.aborted) return;
        setLoadError(
          e instanceof Error ? e.message : "Failed to load platforms.",
        );
      })
      .finally(() => {
        if (!signal?.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    reload(controller.signal);
    return () => controller.abort();
  }, [reload]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    reload();
  }, [reload]);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3000);
  }, []);

  const available = data?.available ?? false;
  const platforms = [...(data?.platforms ?? [])].sort(bySortOrder);
  const enabledCount = platforms.filter((p) => p.enabled).length;
  const totalAccounts = platforms.reduce(
    (sum, p) => sum + p.usage.connectedAccounts,
    0,
  );
  const totalScheduled = platforms.reduce(
    (sum, p) => sum + p.usage.scheduledPosts,
    0,
  );

  const openEdit = (p: Platform) => {
    setDialogPlatform(p);
    setDialogOpen(true);
  };

  const handleSaved = (name: string) => {
    flash(`Platform “${name}” updated.`);
    refresh();
  };

  // ── delete ────────────────────────────────────────────────────────────────
  const openDelete = (p: Platform) => {
    setDeleteError(null);
    setDeleteBlocked(false);
    setDeleteTarget(p);
  };
  const confirmDelete = async (force: boolean) => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const res = await fetch(
        `/api/platforms/${encodeURIComponent(deleteTarget.id)}${force ? "?force=true" : ""}`,
        { method: "DELETE" },
      );
      if (res.ok || res.status === 204) {
        flash(`Platform “${deleteTarget.name}” deleted.`);
        setDeleteTarget(null);
        refresh();
        return;
      }
      const detail = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      const msg = detail?.error || `Request failed (${res.status})`;
      // 409 FailedPrecondition (in use) without force → offer force.
      if (res.status === 409 && !force) {
        setDeleteBlocked(true);
        setDeleteError(msg);
      } else {
        setDeleteError(msg);
      }
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Failed to delete.");
    } finally {
      setDeleteBusy(false);
    }
  };

  // ── reorder ───────────────────────────────────────────────────────────────
  // On drop, splice the dragged row into the target slot, renumber sort_order
  // densely, optimistically reflect it, then persist each changed platform with
  // a whole-resource update (Ogen has no partial update / reorder RPC).
  const persistReorder = useCallback(
    async (source: number, target: number) => {
      if (source === target) return;
      const current = [...(data?.platforms ?? [])].sort(bySortOrder);
      const next = [...current];
      const [moved] = next.splice(source, 1);
      next.splice(target, 0, moved);

      // A reorder only moves rows, so it leaves capabilities and the group
      // allowlist unset: Ogen keeps the stored values, and the save isn't
      // refused because a listed group was deleted or groups can't be checked.
      const updates: Platform[] = [];
      const renumbered = next.map((p, i) => {
        if (p.sortOrder !== i)
          updates.push({
            ...p,
            sortOrder: i,
            capabilities: null,
            audience: null,
          });
        return { ...p, sortOrder: i };
      });
      if (updates.length === 0) return;

      setData((d) => (d ? { ...d, platforms: renumbered } : d));
      setSavingOrder(true);
      try {
        const results = await Promise.all(
          updates.map((p) =>
            fetch(`/api/platforms/${encodeURIComponent(p.id)}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(p),
            }),
          ),
        );
        if (results.some((r) => !r.ok)) {
          flash("Couldn’t save the new order — reverting.");
        }
      } catch {
        flash("Couldn’t save the new order — reverting.");
      } finally {
        setSavingOrder(false);
        refresh(); // resync to server truth either way
      }
    },
    [data, flash, refresh],
  );

  const handleDrop = (target: number) => {
    const source = dragIndex;
    setDragIndex(null);
    setOverIndex(null);
    if (source !== null) void persistReorder(source, target);
  };

  return (
    <div className="rounded-xl bg-primary">
      {/* Header bar */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-6 py-4">
        <div className="min-w-0">
          <h2 className="text-sm font-medium text-foreground">All platforms</h2>
          <p className="mt-1 max-w-xl text-xs text-tertiary-foreground">
            The social platforms Ogen can publish to, with their per-platform
            media and text limits. Disabled platforms are shown muted. Drag the
            handle to reorder; enable/disable from a platform’s edit form.
            Availability shows which workspaces can use an enabled platform.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {!loading && available && (
            <span className="flex items-center gap-2 text-xs text-tertiary-foreground">
              {(refreshing || savingOrder) && (
                <Loader className="size-3.5 border-[1.5px]" />
              )}
              {savingOrder
                ? "Saving order…"
                : `${enabledCount} of ${platforms.length} enabled`}
            </span>
          )}
          <Button
            variant="defaultInverted"
            size="sm"
            className="font-semibold"
            onClick={() => setLimitsOpen(true)}
            disabled={loading || !available}
          >
            <SlidersHorizontalIcon className="size-4" />
            Global limits
          </Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-b-xl">
        {loading ? (
          <SkeletonRows />
        ) : loadError ? (
          <p className="p-6 text-sm text-destructive">{loadError}</p>
        ) : !available ? (
          <p className="p-6 text-sm text-tertiary-foreground">
            The platform-admin service is unavailable. Check that Ogen is running
            and that Harbor’s <code className="font-mono">OGEN_GRPC_ADDR</code> /{" "}
            <code className="font-mono">OGEN_GRPC_TOKEN</code> are configured.
          </p>
        ) : platforms.length === 0 ? (
          <p className="p-6 text-sm text-tertiary-foreground">
            No platforms in the catalog yet.
          </p>
        ) : (
          <div className="divide-y divide-border">
            <div className={`${GRID} px-6 py-2.5`}>
              <HeaderCell label="Platform" />
              <HeaderCell label="Zernio slug" />
              <HeaderCell label="Post types" align="right" />
              <HeaderCell label="Accounts" align="right" />
              <HeaderCell label="Scheduled" align="right" />
              <HeaderCell label="Availability" />
              <HeaderCell label="Status" />
              {/* Empty (but in-flow) placeholder for the actions column. NOT
                  sr-only: that's position:absolute, which drops the cell out of
                  the grid and shifts every header right one column. */}
              <span aria-hidden />
            </div>

            {platforms.map((p, i) => (
              <PlatformRow
                key={p.id || p.zernioId}
                platform={p}
                groups={catalog.groups}
                catalogLoaded={!catalog.loading && catalog.available}
                isOver={overIndex === i && dragIndex !== null && dragIndex !== i}
                onDragStartHandle={(e) => {
                  setDragIndex(i);
                  const row = (e.currentTarget as HTMLElement).closest(
                    "[data-platform-row]",
                  );
                  if (row) e.dataTransfer.setDragImage(row as Element, 12, 12);
                  e.dataTransfer.effectAllowed = "move";
                  // Firefox won't start a drag unless some data is set.
                  e.dataTransfer.setData("text/plain", p.id);
                }}
                onDragOver={(e) => {
                  if (dragIndex === null) return;
                  e.preventDefault();
                  setOverIndex(i);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  handleDrop(i);
                }}
                onDragEnd={() => {
                  setDragIndex(null);
                  setOverIndex(null);
                }}
                onNudge={(delta) => {
                  const target = Math.min(
                    Math.max(i + delta, 0),
                    platforms.length - 1,
                  );
                  if (target !== i) void persistReorder(i, target);
                }}
                onEdit={() => openEdit(p)}
                onDelete={() => openDelete(p)}
              />
            ))}

            {/* Totals footer — sums the Accounts and Scheduled columns across
                every platform (enabled and disabled). Aligned to the same grid
                so the numbers sit right under their columns. */}
            <div
              className={`${GRID} px-6 py-3 text-sm font-medium text-foreground`}
            >
              <span className="text-xs font-semibold uppercase tracking-wide text-tertiary-foreground">
                Total
              </span>
              <span aria-hidden />
              <span aria-hidden />
              <span className="text-right tabular-nums">{totalAccounts}</span>
              <span className="text-right tabular-nums">{totalScheduled}</span>
              <span aria-hidden />
              <span aria-hidden />
              <span aria-hidden />
            </div>
          </div>
        )}
      </div>

      {/* Transient success toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-6 right-6 z-[200] rounded-md border border-border bg-primary px-4 py-2 text-sm text-foreground shadow-xl"
        >
          {toast}
        </div>
      )}

      {/* Edit */}
      <PlatformDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        mode="edit"
        platform={dialogPlatform}
        catalog={catalog}
        onSaved={handleSaved}
      />

      {/* Global limits */}
      <GlobalLimitsDialog
        open={limitsOpen}
        onOpenChange={setLimitsOpen}
        onSaved={() => flash("Global limits saved.")}
      />

      {/* Delete confirmation (with force on in-use) */}
      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(o) => {
          if (!o) setDeleteTarget(null);
        }}
      >
        <DialogContent className="max-w-md">
          {deleteTarget && (
            <>
              <DialogHeader>
                <DialogTitle>Delete {deleteTarget.name}?</DialogTitle>
                <DialogDescription>
                  {deleteBlocked
                    ? "This platform is in use. Force-deleting removes it anyway — connected accounts and scheduled posts are affected. Consider disabling it instead."
                    : "This removes the platform from the catalog. If it’s in use you’ll be offered a force option."}
                </DialogDescription>
              </DialogHeader>
              <UsageSummary platform={deleteTarget} />
              {deleteError && (
                <p className="text-sm text-destructive" role="alert">
                  {deleteError}
                </p>
              )}
              <DialogFooter>
                <Button
                  variant="ghost"
                  onClick={() => setDeleteTarget(null)}
                  disabled={deleteBusy}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructiveInverted"
                  onClick={() => confirmDelete(deleteBlocked)}
                  disabled={deleteBusy}
                >
                  {deleteBusy
                    ? "Deleting…"
                    : deleteBlocked
                      ? "Force delete"
                      : "Delete"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function HeaderCell({
  label,
  align = "left",
}: {
  label: string;
  align?: "left" | "right";
}) {
  return (
    <span
      className={cn(
        "truncate text-xs font-semibold uppercase tracking-wide text-tertiary-foreground",
        align === "right" && "text-right",
      )}
    >
      {label}
    </span>
  );
}

// StatusBadge is the color-coded enabled/disabled label (enable/disable itself
// now lives in the edit form). Emerald when enabled, neutral when disabled.
function StatusBadge({ enabled }: { enabled: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium",
        enabled
          ? "bg-emerald-500/10 text-emerald-700"
          : "bg-neutral-400/15 text-tertiary-foreground",
      )}
    >
      <span
        className={cn(
          "size-1.5 rounded-full",
          enabled ? "bg-emerald-500" : "bg-neutral-400",
        )}
      />
      {enabled ? "Enabled" : "Disabled"}
    </span>
  );
}

// UsageSummary shows the connected-accounts / scheduled-posts footprint that
// drives the delete guard.
function UsageSummary({ platform }: { platform: Platform }) {
  return (
    <div className="flex gap-6 rounded-md border border-border bg-secondary/30 px-4 py-3 text-sm">
      <div>
        <div className="text-lg font-medium tabular-nums text-foreground">
          {platform.usage.connectedAccounts}
        </div>
        <div className="text-xs text-tertiary-foreground">
          connected accounts
        </div>
      </div>
      <div>
        <div className="text-lg font-medium tabular-nums text-foreground">
          {platform.usage.scheduledPosts}
        </div>
        <div className="text-xs text-tertiary-foreground">scheduled posts</div>
      </div>
    </div>
  );
}

function PlatformRow({
  platform,
  groups,
  catalogLoaded,
  isOver,
  onDragStartHandle,
  onDragOver,
  onDrop,
  onDragEnd,
  onNudge,
  onEdit,
  onDelete,
}: {
  platform: Platform;
  groups: CatalogEntry[];
  catalogLoaded: boolean;
  isOver: boolean;
  onDragStartHandle: (e: React.DragEvent) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onNudge: (delta: number) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const types = postTypeCount(platform);
  const typeLabels = Object.values(platform.postTypes ?? {}).join(", ");
  return (
    <div
      data-platform-row
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={cn(
        `${GRID} group relative px-6 py-3.5 text-sm transition-colors hover:bg-secondary/40`,
        !platform.enabled && "opacity-55",
        isOver && "border-t-2 border-foreground",
      )}
    >
      {/* Drag handle (the drag source). Floated into the left gutter — NOT a
          grid column — so the Platform column stays flush-left under the header;
          revealed on row hover / keyboard focus. Also keyboard-operable: ↑/↓
          move the row so reordering isn't drag-only. */}
      <button
        type="button"
        draggable
        onDragStart={onDragStartHandle}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            onNudge(e.key === "ArrowUp" ? -1 : 1);
          }
        }}
        aria-label={`Reorder ${platform.name} — drag, or use arrow keys`}
        className="absolute left-1 top-1/2 flex -translate-y-1/2 cursor-grab items-center justify-center text-quaternary opacity-0 transition-opacity hover:text-secondary-foreground focus-visible:opacity-100 active:cursor-grabbing group-hover:opacity-100"
      >
        <DotsSixVerticalIcon className="size-4" />
      </button>

      {/* Platform name + brand icon, then a chip per non-default capability */}
      <span className="flex min-w-0 items-center gap-2.5">
        <PlatformIcon
          zernioId={platform.zernioId}
          className="text-secondary-foreground"
        />
        <span className="max-w-[60%] shrink-0 truncate font-medium text-foreground">
          {platform.name}
        </span>
        <CapabilityChips platform={platform} />
      </span>

      {/* Zernio slug */}
      <span className="truncate font-mono text-xs text-secondary-foreground">
        {platform.zernioId || (
          <span className="text-tertiary-foreground">—</span>
        )}
      </span>

      {/* Post-type count (labels on hover) */}
      <span
        className="text-right tabular-nums text-secondary-foreground"
        title={typeLabels || undefined}
      >
        {types}
      </span>

      {/* Connected accounts */}
      <span className="text-right tabular-nums text-secondary-foreground">
        {platform.usage.connectedAccounts}
      </span>

      {/* Scheduled posts */}
      <span className="text-right tabular-nums text-secondary-foreground">
        {platform.usage.scheduledPosts}
      </span>

      {/* Who can use it while enabled */}
      <span className="flex min-w-0">
        <AvailabilityCell
          platform={platform}
          groups={groups}
          catalogLoaded={catalogLoaded}
        />
      </span>

      {/* Enabled status (read-only color-coded label) */}
      <StatusBadge enabled={platform.enabled} />

      {/* Actions */}
      <PlatformActions
        name={platform.name}
        onEdit={onEdit}
        onDelete={onDelete}
      />
    </div>
  );
}

function PlatformActions({
  name,
  onEdit,
  onDelete,
}: {
  name: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="smIcon"
          aria-label={`Actions for ${name}`}
          className="h-9 w-9 justify-self-end text-tertiary-foreground data-[state=open]:border-quaternary data-[state=open]:bg-quaternary data-[state=open]:text-primary-foreground"
        >
          <HugeiconsIcon icon={MoreVerticalSquare02Icon} className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="end" sideOffset={6} className="min-w-44">
        <DropdownMenuItem onClick={onEdit}>
          <NotePencilIcon className="size-4" />
          Edit
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={onDelete}>
          <TrashIcon className="size-4" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SkeletonRows() {
  return (
    <div className="divide-y divide-border">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className={`${GRID} px-6 py-3.5`}>
          <div className="flex items-center gap-2.5">
            <div className="size-5 animate-pulse rounded bg-secondary" />
            <div className="h-3 w-28 animate-pulse rounded bg-secondary" />
          </div>
          <div className="h-3 w-20 animate-pulse rounded bg-secondary" />
          <div className="h-3 w-6 animate-pulse rounded bg-secondary justify-self-end" />
          <div className="h-3 w-6 animate-pulse rounded bg-secondary justify-self-end" />
          <div className="h-3 w-6 animate-pulse rounded bg-secondary justify-self-end" />
          <div className="h-3 w-24 animate-pulse rounded bg-secondary" />
          <div className="h-4 w-20 animate-pulse rounded-full bg-secondary" />
          <div className="size-6 animate-pulse rounded bg-secondary justify-self-end" />
        </div>
      ))}
    </div>
  );
}
