"use client";

import { useState } from "react";
import { DotsThreeIcon, PlusIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/toast";
import { Card, Unavailable } from "@/components/feedback/bits";
import { cn } from "@/lib/utils";
import { deleteAudience, errorMessage, updateAudience, type ContactQuery } from "./api";
import { AudienceType, NewListDialog } from "./bits";
import { fmtCount, fmtShortDate, plural, rulesText } from "./labels";
import { SegmentBuilder } from "./SegmentBuilder";
import type { Audience, Condition } from "./types";
import type { AudienceData } from "./useCatalog";

const GRID = "grid grid-cols-[minmax(0,2.6fr)_8rem_6rem_6rem_minmax(0,1fr)_2.5rem] items-center gap-4";

// describe is the line under a list or segment's name.
function describe(a: Audience, data: AudienceData): string {
  if (a.kind === "segment") return rulesText(a.rules, data.catalog);
  if (a.groupId) {
    const g = data.catalog.groups.find((x) => x.id === a.groupId);
    return `Kept in step with the tenant group “${g?.name ?? a.groupId}”`;
  }
  return "Picked by hand or imported";
}

function who(email: string): string {
  return email ? email.split("@")[0] : "";
}

// ListsTab is who a broadcast goes to: segments (rules, counted again at
// every send), lists (fixed people) and synced lists (a tenant group's
// people). ?segment=<id|new> opens the segment builder in its place.
export function ListsTab({
  data,
  segment,
  draft,
  onOpenSegment,
  onOpenContacts,
}: {
  data: AudienceData;
  segment: string | null;
  draft: Condition[] | null;
  onOpenSegment: (id: string | null) => void;
  onOpenContacts: (q: ContactQuery) => void;
}) {
  const toast = useToast();
  const [newList, setNewList] = useState(false);
  const [renaming, setRenaming] = useState<Audience | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const items = data.catalog.lists;

  if (segment) {
    return (
      <SegmentBuilder
        key={segment}
        id={segment === "new" ? null : segment}
        draft={draft}
        data={data}
        onClose={() => onOpenSegment(null)}
        onSaved={(a) => {
          data.reload();
          onOpenSegment(a.id);
        }}
        onDeleted={() => {
          data.reload();
          onOpenSegment(null);
        }}
        onOpenContacts={onOpenContacts}
      />
    );
  }

  const remove = async (a: Audience) => {
    try {
      await deleteAudience(a.id);
      toast(`Deleted ${a.name}.`);
      data.reload();
    } catch (e) {
      toast(errorMessage(e, "Couldn’t delete it."), { tone: "error" });
    } finally {
      setDeleting(null);
    }
  };

  const open = (a: Audience) => (a.kind === "segment" ? onOpenSegment(a.id) : onOpenContacts({ conditions: [], q: "", audience: a.id }));
  const segments = items.filter((a) => a.kind === "segment").length;

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
        <div>
          <h2 className="text-sm font-medium text-foreground">
            All lists and segments
            <span className="font-normal text-tertiary-foreground">
              {" "}
              · {plural(segments, "segment")} · {plural(items.length - segments, "list")}
            </span>
          </h2>
          <p className="text-xs text-tertiary-foreground">
            A segment is a set of rules, counted again at every send. A list is a fixed set of people.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setNewList(true)} disabled={!data.available}>
            <PlusIcon className="size-3.5" />
            New list
          </Button>
          <Button variant="outline" size="sm" onClick={() => onOpenSegment("new")} disabled={!data.available}>
            <PlusIcon className="size-3.5" />
            New segment
          </Button>
        </div>
      </div>

      {data.loading && items.length === 0 ? (
        <p className="p-6 text-sm text-tertiary-foreground">Loading…</p>
      ) : !data.available ? (
        <Unavailable error={data.error ?? undefined} />
      ) : items.length === 0 ? (
        <p className="p-6 text-sm text-tertiary-foreground">
          No lists or segments yet. Make a segment from rules, or a list to pick people by hand or import them.
        </p>
      ) : (
        <div role="table" aria-label="Lists and segments" className="divide-y divide-border overflow-x-auto">
          <div role="row" className={cn(GRID, "px-6 py-2.5 text-xs font-semibold tracking-wide text-tertiary-foreground uppercase")}>
            <span>Name</span>
            <span>Type</span>
            <span className="text-right">Contacts</span>
            <span>Used in</span>
            <span>Last changed</span>
            <span />
          </div>
          {items.map((a) => (
            <div key={a.id} role="row" className={cn(GRID, "px-6 py-3 text-sm transition-colors hover:bg-secondary/40")}>
              <button
                type="button"
                onClick={() => open(a)}
                title={a.kind === "segment" ? "Edit the rules" : "Show its contacts"}
                className="flex min-w-0 cursor-pointer flex-col text-left outline-none focus-visible:underline"
              >
                <span className="w-full truncate font-medium text-foreground">{a.name}</span>
                <span className="w-full truncate text-xs text-tertiary-foreground">{describe(a, data)}</span>
              </button>
              <AudienceType audience={a} />
              <span className="text-right tabular-nums">{fmtCount(a.memberCount)}</span>
              <span className="text-tertiary-foreground" title="Broadcasts will show here once they exist.">
                —
              </span>
              <span className="truncate text-xs text-tertiary-foreground">
                {a.groupId ? "Synced at every send" : `${fmtShortDate(a.updatedAt)}${a.createdBy ? ` · ${who(a.createdBy)}` : ""}`}
              </span>
              <span className="flex justify-end">
                {deleting === a.id ? null : (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="smIcon" aria-label={`More for ${a.name}`}>
                        <DotsThreeIcon className="size-4" weight="bold" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-44">
                      <DropdownMenuItem onSelect={() => onOpenContacts({ conditions: [], q: "", audience: a.id })}>
                        View contacts
                      </DropdownMenuItem>
                      {a.kind === "segment" ? (
                        <DropdownMenuItem onSelect={() => onOpenSegment(a.id)}>Edit rules</DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem onSelect={() => setRenaming(a)}>Rename</DropdownMenuItem>
                      )}
                      <DropdownMenuItem className="text-destructive" onSelect={() => setDeleting(a.id)}>
                        Delete…
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </span>
              {deleting === a.id && (
                <div className="col-span-full flex flex-wrap items-center justify-end gap-2">
                  <span className="mr-auto text-xs text-secondary-foreground">
                    Delete {a.name}? {a.kind === "list" && !a.groupId ? "Its contacts stay; only the list goes." : "No contact is removed."}
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => setDeleting(null)}>
                    Keep
                  </Button>
                  <Button variant="destructiveInverted" size="sm" onClick={() => void remove(a)}>
                    Delete
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <NewListDialog
        open={newList}
        onOpenChange={setNewList}
        groups={data.catalog.groups}
        onCreated={(l) => {
          toast(`Created ${l.name}.`);
          data.reload();
        }}
      />
      <RenameDialog
        audience={renaming}
        onClose={() => setRenaming(null)}
        onSaved={(a) => {
          toast(`Renamed to ${a.name}.`);
          data.reload();
        }}
      />
    </Card>
  );
}

function RenameDialog({
  audience,
  onClose,
  onSaved,
}: {
  audience: Audience | null;
  onClose: () => void;
  onSaved: (a: Audience) => void;
}) {
  const [name, setName] = useState("");
  const [shownFor, setShownFor] = useState<Audience | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (audience !== shownFor) {
    setShownFor(audience);
    setName(audience?.name ?? "");
    setError(null);
  }

  const save = async () => {
    if (!audience || !name.trim()) return;
    setSaving(true);
    try {
      onSaved(await updateAudience(audience.id, { name: name.trim() }));
      onClose();
    } catch (e) {
      setError(errorMessage(e, "Couldn’t rename it."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!audience} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rename list</DialogTitle>
          <DialogDescription className="sr-only">Give the list a new name.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="rename-list">Name</Label>
            <Input id="rename-list" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="defaultInverted" size="sm" disabled={saving || !name.trim()}>
              {saving ? "Saving…" : "Rename"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
