"use client";

import { FileIcon, ImageIcon, StarIcon } from "@phosphor-icons/react";
import { useToast } from "@/components/ui/toast";
import { attachmentURL, errorMessage } from "../api";
import { Card, CardTitle } from "../bits";
import { ASSISTANT_REASON_LABEL, IMPACT_LABEL, PROMPT_LABEL } from "../labels";
import type { Attachment, Feedback } from "../types";

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

// detailRows words the type-specific fields the tester filled in.
function detailRows(f: Feedback): [string, React.ReactNode][] {
  const d = f.details ?? {};
  const rows: [string, React.ReactNode][] = [];
  if (str(d.expected)) rows.push(["Expected", str(d.expected)]);
  if (str(d.impact)) rows.push(["Impact", IMPACT_LABEL[str(d.impact)] ?? str(d.impact)]);
  if (f.summary.rating > 0) {
    rows.push([
      "Rating",
      <span key="r" className="inline-flex items-center gap-0.5" aria-label={`${f.summary.rating} of 5`}>
        {Array.from({ length: 5 }).map((_, i) => (
          <StarIcon key={i} weight={i < f.summary.rating ? "fill" : "regular"} className="size-3.5 text-amber-500" />
        ))}
      </span>,
    ]);
  }
  if (typeof d.quote_ok === "boolean") rows.push(["Quote", d.quote_ok ? "OK to quote" : "Not for quoting"]);
  if (Array.isArray(d.reasons) && d.reasons.length > 0) {
    rows.push(["Reasons", d.reasons.map((r) => ASSISTANT_REASON_LABEL[String(r)] ?? String(r)).join(", ")]);
  }
  if (f.promptKey) rows.push(["Prompt", PROMPT_LABEL[f.promptKey] ?? f.promptKey]);
  if (f.assistantMessageId) rows.push(["Assistant answer", <code key="a" className="font-mono text-xs">{f.assistantMessageId}</code>]);
  return rows;
}

function retentionDays(a: Attachment): number {
  if (!a.purgedAt) return 0;
  return Math.round((new Date(a.purgedAt).getTime() - new Date(a.createdAt).getTime()) / 86_400_000);
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// MessageCard is what the tester sent: the text, the type's details and the
// attachments. An attachment opens through a freshly signed URL.
export function MessageCard({ feedback }: { feedback: Feedback }) {
  const toast = useToast();
  const rows = detailRows(feedback);
  const images = feedback.attachments.filter((a) => a.kind === "image" && !a.purged);
  const others = feedback.attachments.filter((a) => a.kind !== "image" || a.purged);

  const openAttachment = async (a: Attachment) => {
    // Open the tab synchronously so the browser allows it, then point it at
    // the signed URL.
    const tab = window.open("", "_blank");
    try {
      const { url } = await attachmentURL(a.id);
      if (tab) tab.location.href = url;
      else window.location.assign(url);
    } catch (e) {
      tab?.close();
      toast(errorMessage(e, "Couldn’t open the attachment."), { tone: "error" });
    }
  };

  return (
    <Card>
      <CardTitle>Message</CardTitle>
      <div className="space-y-4 px-5 py-4">
        <p className="text-sm leading-6 whitespace-pre-wrap text-foreground">{feedback.message}</p>
        {rows.length > 0 && (
          <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-1.5 border-t border-border pt-3 text-sm">
            {rows.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-tertiary-foreground">{k}</dt>
                <dd className="min-w-0 text-foreground">{v}</dd>
              </div>
            ))}
          </dl>
        )}
        {images.length > 0 && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {images.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => void openAttachment(a)}
                title={`${a.name} · ${size(a.sizeBytes)}`}
                className="group relative aspect-video cursor-pointer overflow-hidden rounded-[3px] border border-border bg-secondary"
              >
                {a.url ? (
                  // Signed thumbnails from Ogen's storage; not optimised by Next.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={a.url} alt={a.name} className="size-full object-cover transition-opacity group-hover:opacity-90" />
                ) : (
                  <ImageIcon className="m-auto size-6 text-tertiary-foreground" />
                )}
              </button>
            ))}
          </div>
        )}
        {others.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {others.map((a) => (
              <li key={a.id}>
                {a.purged ? (
                  <span className="inline-flex items-center gap-1.5 rounded-[3px] border border-dashed border-border px-2 py-1 text-xs text-tertiary-foreground">
                    <FileIcon className="size-3.5" />
                    {a.name} · Deleted after {retentionDays(a)} days
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void openAttachment(a)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-[3px] border border-border px-2 py-1 text-xs text-secondary-foreground hover:text-foreground"
                  >
                    <FileIcon className="size-3.5" />
                    {a.name} · {size(a.sizeBytes)}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
