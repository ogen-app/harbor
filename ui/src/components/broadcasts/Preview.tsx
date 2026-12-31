"use client";

import { useEffect, useState } from "react";
import { CaretDownIcon } from "@phosphor-icons/react";
import { errorMessage, listContacts } from "@/components/audience/api";
import type { Contact } from "@/components/audience/types";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { previewBroadcast, type PreviewInput } from "./api";
import { typeName } from "./editor/catalog";
import { EmailFrame } from "./EmailFrame";
import { ogenMessage } from "./labels";
import type { RenderedEmail } from "./types";

type View = "both" | "desktop" | "phone" | "text";

const VIEWS: { key: View; label: string }[] = [
  { key: "both", label: "Desktop and phone" },
  { key: "desktop", label: "Desktop" },
  { key: "phone", label: "Phone" },
  { key: "text", label: "Plain text" },
];

// Preview is the email as ogen renders it for one contact: the renderer the
// real send uses, so what's shown is what sends.
export function Preview({ input, audienceId }: { input: PreviewInput; audienceId: string }) {
  const [view, setView] = useState<View>("both");
  const [contact, setContact] = useState<Contact | null>(null);
  const [rendered, setRendered] = useState<RenderedEmail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // The editor's document is read once per preview: switching back to Write
  // and here again renders it afresh.
  const [snapshot] = useState(() => JSON.stringify(input));

  // Preview as the first contact of the audience until another is picked.
  useEffect(() => {
    if (!audienceId) return;
    const ctl = new AbortController();
    listContacts({ conditions: [], q: "", audience: audienceId }, { pageSize: 1 }, ctl.signal)
      .then((r) => setContact((c) => c ?? r.items[0] ?? null))
      .catch(() => {});
    return () => ctl.abort();
  }, [audienceId]);

  useEffect(() => {
    const ctl = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    previewBroadcast({ ...(JSON.parse(snapshot) as PreviewInput), contactId: contact?.id ?? "" }, ctl.signal)
      .then((r) => {
        setRendered(r);
        setError(null);
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setError(ogenMessage(errorMessage(e, "Couldn’t render the email."), typeName));
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
    return () => ctl.abort();
  }, [snapshot, contact]);

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Preview" options={VIEWS} value={view} onChange={setView} />
        <div className="flex items-center gap-2 text-xs text-tertiary-foreground">
          {loading && <Spinner className="size-3.5" />}
          Previewing as
          <ContactPicker audienceId={audienceId} contact={contact} onPick={setContact} />
        </div>
      </div>

      {error ? (
        <p className="bg-primary p-6 text-sm text-destructive">{error}</p>
      ) : !rendered ? (
        <div className="h-[640px] animate-pulse bg-primary/60" />
      ) : view === "text" ? (
        <pre className="mx-auto w-full max-w-[640px] bg-primary p-6 text-[13px] leading-relaxed whitespace-pre-wrap text-foreground">
          {rendered.text}
        </pre>
      ) : (
        <div className={cn("flex items-start justify-center gap-8", loading && "opacity-60")}>
          {(view === "both" || view === "desktop") && (
            <div className="flex w-full max-w-[640px] flex-col bg-primary">
              <InboxLine subject={rendered.subject} />
              <EmailFrame title="Desktop preview" html={rendered.html} className="h-[900px] w-full" />
            </div>
          )}
          {(view === "both" || view === "phone") && (
            <div className="shrink-0 rounded-[36px] border-[10px] border-[#151515] bg-[#151515]">
              <EmailFrame title="Phone preview" html={rendered.html} className="h-[740px] w-[375px] rounded-[26px]" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function InboxLine({ subject }: { subject: string }) {
  return (
    <div className="border-b border-border px-4 py-2.5 text-[13px]">
      <span className="text-tertiary-foreground">Subject </span>
      <span className="font-medium">{subject || "No subject"}</span>
    </div>
  );
}

// ContactPicker picks whose personal fields fill the preview. "Nobody" shows
// each field's fallback.
function ContactPicker({ audienceId, contact, onPick }: { audienceId: string; contact: Contact | null; onPick: (c: Contact | null) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Contact[]>([]);

  useEffect(() => {
    if (!open) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      listContacts({ conditions: [], q, audience: audienceId }, { pageSize: 8 }, ctl.signal)
        .then((r) => setItems(r.items))
        .catch(() => {});
    }, 200);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [open, q, audienceId]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex h-8 cursor-pointer items-center gap-1.5 border border-border bg-primary px-2.5 text-[13px] text-foreground outline-none hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {contact ? contact.name || contact.email : "Nobody (fallbacks)"}
          <CaretDownIcon className="size-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-2">
        <Input inputSize="sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder={audienceId ? "Search the audience" : "Search contacts"} autoFocus />
        <ul className="mt-2 max-h-64 overflow-y-auto">
          <li>
            <PickerRow
              title="Nobody"
              sub="Every field shows its fallback"
              onClick={() => {
                onPick(null);
                setOpen(false);
              }}
            />
          </li>
          {items.map((c) => (
            <li key={c.id}>
              <PickerRow
                title={c.name || c.email}
                sub={[c.name ? c.email : "", c.workspaces[0]?.tenantName].filter(Boolean).join(" · ")}
                onClick={() => {
                  onPick(c);
                  setOpen(false);
                }}
              />
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function PickerRow({ title, sub, onClick }: { title: string; sub: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full cursor-pointer flex-col px-2 py-1.5 text-left outline-none hover:bg-secondary focus-visible:bg-secondary">
      <span className="truncate text-[13px]">{title}</span>
      {sub && <span className="truncate text-[11px] text-tertiary-foreground">{sub}</span>}
    </button>
  );
}
