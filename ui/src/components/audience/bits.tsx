"use client";

import { useState } from "react";
import { ArrowsClockwiseIcon, FunnelSimpleIcon, ListBulletsIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { createAudience, errorMessage } from "./api";
import { STATUS_HINT, STATUS_LABEL, STATUS_TONE } from "./labels";
import type { Audience, ContactStatus } from "./types";

// Small pieces the Audience tabs share.

export function StatusPill({ status }: { status: ContactStatus }) {
  return (
    <span
      title={STATUS_HINT[status]}
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-semibold whitespace-nowrap",
        STATUS_TONE[status] ?? STATUS_TONE.unsubscribed,
      )}
    >
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

// AudienceType is a list or segment's type as a glyph plus a word.
export function AudienceType({ audience }: { audience: Pick<Audience, "kind" | "groupId"> }) {
  const [Icon, word] =
    audience.kind === "segment"
      ? [FunnelSimpleIcon, "Segment"]
      : audience.groupId
        ? [ArrowsClockwiseIcon, "Synced list"]
        : [ListBulletsIcon, "List"];
  return (
    <span className="inline-flex items-center gap-1.5 text-secondary-foreground">
      <Icon className="size-4 shrink-0 text-tertiary-foreground" weight="bold" aria-hidden />
      {word}
    </span>
  );
}

// isStaticList says whether contacts can be added to an audience by hand.
export function isStaticList(a: Audience): boolean {
  return a.kind === "list" && !a.groupId;
}

// Initials is the round mark for a contact.
export function Initials({ name, email, className }: { name: string; email: string; className?: string }) {
  const source = (name || email).trim();
  const parts = source.split(/[\s@.]+/).filter(Boolean);
  const text = (parts.length >= 2 ? parts[0][0] + parts[1][0] : source.slice(0, 2)).toUpperCase();
  return (
    <span
      className={cn(
        "inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-foreground text-sm font-semibold text-primary",
        className,
      )}
    >
      {text}
    </span>
  );
}

// AddToListMenu picks a static list, or names a new one, for contacts.
export function AddToListMenu({
  lists,
  onPick,
  onCreated,
  trigger,
  align = "start",
}: {
  lists: Audience[];
  onPick: (list: Audience) => void;
  // A list made from the menu; the caller adds the contacts to it too.
  onCreated?: (list: Audience) => void;
  trigger: React.ReactNode;
  align?: "start" | "end";
}) {
  const [naming, setNaming] = useState(false);
  const statics = lists.filter(isStaticList);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
        <DropdownMenuContent align={align} className="max-h-80 min-w-56 overflow-y-auto">
          <DropdownMenuLabel className="text-xs text-tertiary-foreground">Add to list</DropdownMenuLabel>
          {statics.length === 0 && (
            <p className="px-2 py-1.5 text-sm text-tertiary-foreground">No lists you can add to yet.</p>
          )}
          {statics.map((l) => (
            <DropdownMenuItem key={l.id} onSelect={() => onPick(l)}>
              <span className="flex-1 truncate">{l.name}</span>
              <span className="text-xs text-tertiary-foreground tabular-nums">{l.memberCount.toLocaleString()}</span>
            </DropdownMenuItem>
          ))}
          {onCreated && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setNaming(true)}>New list…</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {onCreated && (
        <NewListDialog open={naming} onOpenChange={setNaming} groups={[]} onCreated={onCreated} />
      )}
    </>
  );
}

// NewListDialog names a list. With groups, it can instead keep the list in
// step with a tenant group.
export function NewListDialog({
  open,
  onOpenChange,
  groups,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  groups: { id: string; name: string }[];
  onCreated: (list: Audience) => void;
}) {
  const [name, setName] = useState("");
  const [groupId, setGroupId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setName("");
    setGroupId("");
    setError(null);
  };

  const save = async () => {
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const list = await createAudience({ name: name.trim(), kind: "list", groupId: groupId || undefined });
      onCreated(list);
      onOpenChange(false);
      reset();
    } catch (e) {
      setError(errorMessage(e, "Couldn’t create the list."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v);
        if (!v) reset();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New list</DialogTitle>
          <DialogDescription>
            A list is a fixed set of people: picked by hand, imported{groups.length > 0 ? ", or kept in step with a tenant group" : ""}.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="list-name">Name</Label>
            <Input id="list-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Agencies" />
          </div>
          {groups.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="list-group">Members</Label>
              <select
                id="list-group"
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                className="h-10 w-full border-b border-quaternary bg-input px-3 text-sm outline-none focus-visible:border-foreground"
              >
                <option value="">Picked by hand or imported</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    Kept in step with the tenant group “{g.name}”
                  </option>
                ))}
              </select>
              {groupId && (
                <p className="text-xs text-tertiary-foreground">
                  Its members are the contacts whose workspaces are in the group, counted at every send. You can’t add
                  people to it by hand.
                </p>
              )}
            </div>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="defaultInverted" size="sm" disabled={!name.trim() || saving}>
              {saving ? "Creating…" : "Create list"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
