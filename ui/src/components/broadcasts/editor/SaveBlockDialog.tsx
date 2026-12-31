"use client";

import { useEffect, useState } from "react";
import { errorMessage } from "@/components/audience/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createSavedBlock } from "../api";
import type { Block, SavedBlock } from "../types";
import { forSaving, typeName } from "./catalog";

// SaveBlockDialog saves blocks from the email so anyone can insert them from
// / or the library.
export function SaveBlockDialog({
  blocks,
  onClose,
  onSaved,
}: {
  blocks: Block[] | null;
  onClose: () => void;
  onSaved: (b: SavedBlock) => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!blocks) return;
    // A fresh dialog for each selection.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setName("");
    setDescription("");
    setError(null);
  }, [blocks]);

  const kinds = (blocks ?? []).map((b) => typeName(b.type));
  const one = blocks?.length === 1;
  const what = `${one ? "the selected block" : `the ${blocks?.length ?? 0} selected blocks`} (${kinds.join(", ")})`;

  const save = async () => {
    if (!blocks || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await createSavedBlock({ name: name.trim(), description: description.trim(), blocks: forSaving(blocks) });
      onSaved(saved);
      onClose();
    } catch (e) {
      setError(errorMessage(e, "Couldn’t save the block."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!blocks} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Save as block</DialogTitle>
          <DialogDescription>
            Save {what} so anyone can insert {one ? "it" : "them"} from / or the library.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sb-name">Name</Label>
            <Input id="sb-name" inputSize="sm" value={name} onChange={(e) => setName(e.target.value)} placeholder="Webinar promo" autoFocus />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sb-desc">Description</Label>
            <Input id="sb-desc" inputSize="sm" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Image, title, date and a sign-up button" />
          </div>
          <p className="bg-secondary px-3 py-2 text-[12px] leading-4 text-secondary-foreground">
            Inserting a saved block adds a copy. Editing the saved block later doesn’t change emails that already use it.
          </p>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="defaultInverted" size="sm" disabled={!name.trim() || busy}>
              {busy ? "Saving…" : "Save block"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
