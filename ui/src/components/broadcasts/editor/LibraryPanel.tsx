"use client";

import { useRef, useState } from "react";
import { BookmarkSimpleIcon, TrashIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { errorMessage } from "@/components/audience/api";
import { fmtShortDate } from "@/components/audience/labels";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { deleteSavedBlock, uploadImage } from "../api";
import type { SavedBlock } from "../types";
import { copySaved, IMAGE_ITEM, insertBlocks, LIBRARY_MIME, OGEN_ITEMS, savedSummary, type CatalogItem, type LibraryDrag } from "./catalog";
import { ACCEPT, checkImageFile, LibraryGrid } from "./ImageBlock";
import type { EmailEditor } from "./schema";

type Tab = "blocks" | "saved" | "images";

// LibraryPanel is the composer's right column: every block as a picture,
// the team's saved blocks and the uploaded images. A click inserts at the
// cursor; a drag inserts where it's dropped.
export function LibraryPanel({
  editor,
  editable,
  saved,
  onSavedChange,
}: {
  editor: EmailEditor;
  editable: boolean;
  saved: SavedBlock[];
  onSavedChange: () => void;
}) {
  const [tab, setTab] = useState<Tab>("blocks");
  const [imagesKey, setImagesKey] = useState(0);

  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-border bg-primary">
      <div role="tablist" className="flex gap-5 border-b border-border px-4">
        {(
          [
            ["blocks", "Blocks"],
            ["saved", "Saved"],
            ["images", "Images"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "-mb-px cursor-pointer border-b-2 py-3 text-[13px] outline-none",
              tab === key ? "border-foreground font-semibold text-foreground" : "border-transparent text-tertiary-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className={cn("flex-1 overflow-y-auto p-4", !editable && "pointer-events-none opacity-50")} aria-disabled={!editable}>
        {tab === "blocks" ? (
          <>
            <p className="mb-3 text-[12px] leading-4 text-tertiary-foreground">Drag a block onto the email, or click to add it where the cursor is.</p>
            <div className="flex flex-col gap-2">
              {[...OGEN_ITEMS, IMAGE_ITEM].map((item) => (
                <BlockTile key={item.type} item={item} onClick={() => insertBlocks(editor, [{ type: item.type }])} />
              ))}
            </div>
            {saved.length > 0 && (
              <>
                <p className="mt-6 mb-2 text-[11px] font-semibold tracking-wide text-tertiary-foreground uppercase">Saved by the team</p>
                <SavedList editor={editor} saved={saved} />
              </>
            )}
          </>
        ) : tab === "saved" ? (
          <SavedTab editor={editor} saved={saved} onChange={onSavedChange} />
        ) : (
          <ImagesTab key={imagesKey} editor={editor} onUploaded={() => setImagesKey((k) => k + 1)} />
        )}
      </div>
    </aside>
  );
}

function drag(payload: LibraryDrag) {
  return (e: React.DragEvent) => {
    e.dataTransfer.setData(LIBRARY_MIME, JSON.stringify(payload));
    e.dataTransfer.effectAllowed = "copy";
  };
}

function BlockTile({ item, onClick }: { item: CatalogItem; onClick: () => void }) {
  return (
    <button
      type="button"
      draggable
      onDragStart={drag({ kind: "block", type: item.type })}
      onClick={onClick}
      className="flex cursor-pointer items-center gap-3 border border-border p-2 text-left outline-none hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex h-12 w-20 shrink-0 items-center justify-center bg-secondary">
        <Thumb type={item.type} />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="flex items-center gap-1.5 text-[13px] font-medium">
          {item.icon}
          {item.title}
        </span>
        <span className="text-[12px] leading-4 text-tertiary-foreground">{item.subtext}</span>
      </span>
    </button>
  );
}

// Thumb is a small picture of what a block looks like in the email.
function Thumb({ type }: { type: string }) {
  const bar = (w: string, dark = false) => <span className={cn("block h-1 rounded-[1px]", dark ? "bg-[#151515]" : "bg-[#d6d2cc]")} style={{ width: w }} />;
  const img = (cls = "h-5 w-8") => <span className={cn("block rounded-[1px] bg-[#c5ddd8]", cls)} />;
  switch (type) {
    case "button":
      return <span className="rounded-[2px] bg-[#151515] px-2 py-1 text-[8px] font-semibold tracking-wide text-white uppercase">Button</span>;
    case "releaseItem":
      return (
        <span className="flex w-14 flex-col gap-1 border-t border-[#d6d2cc] pt-1.5">
          <span className="block h-1 w-4 bg-[#8fb9b0]" />
          {bar("80%", true)}
          {bar("100%")}
        </span>
      );
    case "featureHighlight":
      return (
        <span className="flex items-center gap-1.5">
          {img("h-7 w-6")}
          <span className="flex w-7 flex-col gap-1">
            {bar("100%", true)}
            {bar("80%")}
            <span className="block h-1.5 w-5 bg-[#151515]" />
          </span>
        </span>
      );
    case "twoColumns":
      return (
        <span className="flex gap-1.5">
          {[0, 1].map((i) => (
            <span key={i} className="flex w-6 flex-col gap-1">
              {img("h-3 w-6")}
              {bar("100%")}
            </span>
          ))}
        </span>
      );
    case "promoCode":
      return <span className="border border-dashed border-[#8b857c] bg-white px-1.5 py-0.5 text-[8px] font-bold tracking-[0.15em]">PRO3FREE</span>;
    case "event":
      return (
        <span className="flex items-center gap-1.5">
          <span className="flex flex-col items-center border border-[#151515] bg-white px-1 text-[6px] leading-[7px] font-semibold">
            JAN<span className="text-[9px] leading-[10px] font-bold">14</span>
          </span>
          <span className="flex w-7 flex-col gap-1">
            {bar("100%", true)}
            {bar("70%")}
          </span>
        </span>
      );
    case "divider":
      return <span className="block h-px w-14 bg-[#b8b2aa]" />;
    case "spacer":
      return <span className="block h-5 w-14 border-y border-dashed border-[#b8b2aa]" />;
    case "image":
      return img("h-8 w-14");
    default:
      return null;
  }
}

function SavedList({ editor, saved }: { editor: EmailEditor; saved: SavedBlock[] }) {
  return (
    <ul className="divide-y divide-border border-y border-border">
      {saved.map((s) => (
        <li key={s.id}>
          <button
            type="button"
            draggable
            onDragStart={drag({ kind: "saved", id: s.id })}
            onClick={() => insertBlocks(editor, copySaved(s))}
            title={s.description || savedSummary(s)}
            className="flex w-full cursor-pointer items-center gap-2 py-2.5 text-left text-[13px] outline-none hover:bg-secondary/50 focus-visible:bg-secondary/50"
          >
            <BookmarkSimpleIcon className="size-3.5 shrink-0 text-tertiary-foreground" />
            <span className="min-w-0 flex-1 truncate">{s.name}</span>
            <span className="shrink-0 text-[11px] text-tertiary-foreground">
              {firstName(s.createdBy)} · {fmtShortDate(s.updatedAt)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function firstName(email: string): string {
  const local = email.split("@")[0] ?? "";
  return local ? local.charAt(0).toUpperCase() + local.slice(1) : "—";
}

function SavedTab({ editor, saved, onChange }: { editor: EmailEditor; saved: SavedBlock[]; onChange: () => void }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState<string | null>(null);
  if (saved.length === 0) {
    return (
      <p className="text-[13px] text-tertiary-foreground">
        Nothing saved yet. Select blocks in the email, open the handle beside them and choose <span className="font-medium text-foreground">Save as block</span>.
      </p>
    );
  }
  return (
    <>
      <p className="mb-3 text-[12px] leading-4 text-tertiary-foreground">
        Inserting a saved block adds a copy. Changing or deleting it later doesn’t change emails that already use it.
      </p>
      <ul className="divide-y divide-border border-y border-border">
        {saved.map((s) => (
          <li key={s.id} className="flex flex-col gap-1 py-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                draggable
                onDragStart={drag({ kind: "saved", id: s.id })}
                onClick={() => insertBlocks(editor, copySaved(s))}
                className="min-w-0 flex-1 cursor-pointer truncate text-left text-[13px] font-medium outline-none hover:underline focus-visible:underline"
              >
                {s.name}
              </button>
              {confirm === s.id ? (
                <span className="flex items-center gap-1">
                  <Button
                    variant="destructive"
                    size="sm"
                    className="h-6 px-2"
                    onClick={async () => {
                      try {
                        await deleteSavedBlock(s.id);
                        onChange();
                      } catch (e) {
                        toast(errorMessage(e, "Couldn’t delete the saved block."), { tone: "error" });
                      }
                      setConfirm(null);
                    }}
                  >
                    Delete
                  </Button>
                  <Button variant="ghost" size="sm" className="h-6 px-2" onClick={() => setConfirm(null)}>
                    Keep
                  </Button>
                </span>
              ) : (
                <button
                  type="button"
                  aria-label={`Delete ${s.name}`}
                  onClick={() => setConfirm(s.id)}
                  className="cursor-pointer p-1 text-tertiary-foreground outline-none hover:text-destructive focus-visible:text-destructive"
                >
                  <TrashIcon className="size-3.5" />
                </button>
              )}
            </div>
            <p className="text-[12px] text-tertiary-foreground">{savedSummary(s)}</p>
            <p className="text-[11px] text-tertiary-foreground tabular-nums">
              Used in {s.usedIn} · {firstName(s.createdBy)} · {fmtShortDate(s.updatedAt)}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}

function ImagesTab({ editor, onUploaded }: { editor: EmailEditor; onUploaded: () => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const upload = async (f: File | undefined) => {
    if (!f) return;
    const bad = checkImageFile(f);
    if (bad) {
      toast(bad, { tone: "error" });
      return;
    }
    setBusy(true);
    try {
      await uploadImage(f);
      onUploaded();
    } catch (e) {
      toast(errorMessage(e, "The image couldn’t be uploaded."), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <Button variant="outline" size="sm" className="self-start" onClick={() => input.current?.click()} disabled={busy}>
        <UploadSimpleIcon className="size-3.5" />
        {busy ? "Uploading…" : "Upload an image"}
      </Button>
      <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => void upload(e.target.files?.[0])} />
      <p className="text-[12px] leading-4 text-tertiary-foreground">PNG, JPG or GIF up to 5 MB. Click one to add it where the cursor is, or drag it.</p>
      <LibraryGrid className="max-h-none grid-cols-2" onPick={(img) => insertBlocks(editor, [{ type: "image", props: { url: img.url, alt: img.alt } }])} />
    </div>
  );
}
