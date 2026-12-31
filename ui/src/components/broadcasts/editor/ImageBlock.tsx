"use client";

import { useEffect, useRef, useState } from "react";
import { UploadSimpleIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/components/audience/api";
import { listImages, uploadImage } from "../api";
import type { EmailImage } from "../types";
import { LIBRARY_MIME } from "./catalog";
import { IMAGE_WIDTH_PX, isHttpsURL } from "./email";
import { BlockFrame, type SettingsField } from "./settings";

const IMAGE_FIELDS: SettingsField[] = [
  {
    kind: "segmented",
    prop: "width",
    label: "Size",
    options: [
      { key: "small", label: "S" },
      { key: "medium", label: "M" },
      { key: "full", label: "Full" },
    ],
  },
  {
    kind: "text",
    prop: "alt",
    label: "Alt text",
    hint: "Read aloud by screen readers and shown when images are off. Needed to send.",
  },
  { kind: "link", prop: "href", label: "Link when clicked" },
  { kind: "text", prop: "caption", label: "Caption" },
  { kind: "image", prop: "url", label: "Address" },
];

export const ACCEPT = "image/png,image/jpeg,image/gif";
export const MAX_IMAGE_BYTES = 5 << 20;

// checkImageFile is ogen's upload rule, checked before sending the file.
export function checkImageFile(f: File): string | null {
  if (!ACCEPT.split(",").includes(f.type)) return "PNG, JPG or GIF only";
  if (f.size > MAX_IMAGE_BYTES) return "The image must be at most 5 MB";
  return null;
}

type Props = Record<string, unknown>;

export function ImageBlock({
  block,
  editable,
  onChange,
  problems,
}: {
  block: { id: string; props: { url: string; alt: string; href: string; width: string; caption: string } & Props };
  editable: boolean;
  onChange: (patch: Props) => void;
  problems: string[];
}) {
  const p = block.props;
  if (!p.url) {
    return editable ? (
      <ImagePicker onPick={(img) => onChange({ url: img.url, alt: p.alt || img.alt })} />
    ) : (
      <div className="email-img-placeholder">No image</div>
    );
  }
  const width = IMAGE_WIDTH_PX[p.width as keyof typeof IMAGE_WIDTH_PX] ?? IMAGE_WIDTH_PX.full;
  return (
    <BlockFrame
      id={block.id}
      title="Image"
      editable={editable}
      props={p}
      fields={IMAGE_FIELDS}
      problems={problems}
      onChange={onChange}
      extra={
        <Button variant="outline" size="sm" className="mt-4" onClick={() => onChange({ url: "" })}>
          Replace image
        </Button>
      }
    >
      <figure className="email-image">
        {isHttpsURL(p.url) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.url} alt={p.alt} style={{ width, maxWidth: "100%" }} className="email-img" />
        ) : (
          <div className="email-img-placeholder">Image</div>
        )}
        {p.caption && <figcaption className="email-caption">{p.caption}</figcaption>}
      </figure>
    </BlockFrame>
  );
}

type Tab = "upload" | "library" | "link";

// ImagePicker is an empty image block: upload a file, pick one from the
// library, or paste an address.
export function ImagePicker({ onPick }: { onPick: (img: { url: string; alt: string }) => void }) {
  const [tab, setTab] = useState<Tab>("upload");
  return (
    <div className="email-picker" contentEditable={false}>
      <div role="tablist" className="flex gap-4 border-b border-border px-3">
        {(
          [
            ["upload", "Upload"],
            ["library", "Library"],
            ["link", "Link"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "-mb-px border-b-2 py-2 text-[13px] outline-none",
              tab === key ? "border-foreground font-medium text-foreground" : "border-transparent text-tertiary-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="p-3">
        {tab === "upload" ? <UploadTab onPick={onPick} /> : tab === "library" ? <LibraryGrid onPick={onPick} /> : <LinkTab onPick={onPick} />}
      </div>
    </div>
  );
}

function UploadTab({ onPick }: { onPick: (img: EmailImage) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  const send = async (f: File | undefined) => {
    if (!f) return;
    const bad = checkImageFile(f);
    if (bad) {
      setError(bad);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onPick(await uploadImage(f));
    } catch (e) {
      setError(errorMessage(e, "The image couldn’t be uploaded"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          e.stopPropagation();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        void send(e.dataTransfer.files[0]);
      }}
      className={cn(
        "flex flex-col items-center gap-1.5 border border-dashed border-quaternary px-4 py-6 text-center text-[13px]",
        over && "border-foreground bg-secondary",
      )}
    >
      {busy ? (
        <Spinner className="size-4" />
      ) : (
        <UploadSimpleIcon className="size-4 text-secondary-foreground" />
      )}
      <p>
        Drop an image, paste one, or{" "}
        <button type="button" className="cursor-pointer underline" onClick={() => input.current?.click()} disabled={busy}>
          choose a file
        </button>
      </p>
      <p className="text-[12px] text-tertiary-foreground">PNG, JPG or GIF · up to 5 MB</p>
      {error && <p className="text-[12px] text-destructive">{error}</p>}
      <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => void send(e.target.files?.[0])} />
    </div>
  );
}

export function LibraryGrid({ onPick, className }: { onPick: (img: EmailImage) => void; className?: string }) {
  const [images, setImages] = useState<EmailImage[] | null>(null);
  const [next, setNext] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const ctl = new AbortController();
    listImages(undefined, ctl.signal)
      .then((r) => {
        if (!r.available) setError(r.error || "The library is unavailable");
        setImages(r.items);
        setNext(r.nextPageToken);
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setError(errorMessage(e, "The library couldn’t be loaded"));
      });
    return () => ctl.abort();
  }, []);

  const more = async () => {
    setLoadingMore(true);
    try {
      const r = await listImages(next);
      if (!r.available) throw new Error(r.error || "The library is unavailable");
      setImages((all) => [...(all ?? []), ...r.items]);
      setNext(r.nextPageToken);
    } catch (e) {
      setError(errorMessage(e, "Older images couldn’t be loaded"));
    } finally {
      setLoadingMore(false);
    }
  };

  if (!images) return error ? <p className="text-[13px] text-destructive">{error}</p> : <Spinner className="size-4" />;
  if (images.length === 0) return error ? <p className="text-[13px] text-destructive">{error}</p> : <p className="text-[13px] text-tertiary-foreground">No images uploaded yet.</p>;
  return (
    <div className="flex flex-col gap-2">
      <div className={cn("grid max-h-64 grid-cols-3 gap-2 overflow-y-auto", className)}>
        {images.map((img) => (
          <button
            key={img.id}
            type="button"
            onClick={() => onPick(img)}
            title={img.alt || "No alt text"}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(LIBRARY_MIME, JSON.stringify({ kind: "image", url: img.url, alt: img.alt }));
              e.dataTransfer.effectAllowed = "copy";
            }}
            className="aspect-[4/3] cursor-pointer overflow-hidden border border-border bg-secondary outline-none hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={img.url} alt={img.alt} className="size-full object-cover" />
          </button>
        ))}
      </div>
      {error && <p className="text-[12px] text-destructive">{error}</p>}
      {next && (
        <Button variant="outline" size="sm" className="self-start" onClick={() => void more()} disabled={loadingMore}>
          {loadingMore ? "Loading…" : "Older images"}
        </Button>
      )}
    </div>
  );
}

function LinkTab({ onPick }: { onPick: (img: { url: string; alt: string }) => void }) {
  const [url, setUrl] = useState("");
  const ok = isHttpsURL(url.trim());
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onPick({ url: url.trim(), alt: "" });
      }}
    >
      <Input inputSize="sm" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https:// address of the image" />
      <Button type="submit" size="sm" variant="defaultInverted" disabled={!ok}>
        Use
      </Button>
    </form>
  );
}
