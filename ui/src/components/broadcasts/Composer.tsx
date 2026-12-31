"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeftIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { errorMessage, previewAudience } from "@/components/audience/api";
import { fmtCount } from "@/components/audience/labels";
import { HttpError } from "@/components/pnl/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { cancelBroadcast, getBroadcast, listSavedBlocks, previewBroadcast, updateBroadcast } from "./api";
import { EmailEditor, useEmailEditor } from "./editor/EmailEditor";
import { GMAIL_CLIP_BYTES, WARN_BYTES } from "./editor/email";
import { LibraryPanel } from "./editor/LibraryPanel";
import { SaveBlockDialog } from "./editor/SaveBlockDialog";
import { blockSettings } from "./editor/settings";
import { typeName } from "./editor/catalog";
import { audienceName, fmtDateTime, fmtKB, fmtTime, ogenMessage, StatusPill, topicName, type MarketingCatalog } from "./labels";
import { Preview } from "./Preview";
import { SendTestButton } from "./SendTest";
import type { Block, Broadcast, BroadcastInput, SavedBlock } from "./types";

type Envelope = Omit<BroadcastInput, "content">;

function envelopeOf(b: Broadcast): Envelope {
  return {
    name: b.name,
    label: b.label,
    subject: b.subject,
    previewText: b.previewText,
    fromName: b.fromName,
    replyTo: b.replyTo,
    topic: b.topic,
    audienceId: b.audienceId,
  };
}

type SaveState = { state: "idle" } | { state: "saving" } | { state: "saved"; at: string } | { state: "error"; message: string };

const SAVE_DELAY = 800;
const SIZE_DELAY = 1500;
const LABELS = ["Changelog", "Launch", "Invite", "Offer", "News"];

// Composer is a broadcast being written: its envelope, the email itself in
// the BlockNote editor, and the library. Drafts save as they're edited; a
// scheduled broadcast is cancelled back to a draft to edit it.
export function Composer({
  broadcastId,
  catalog,
  onBack,
  onReview,
}: {
  broadcastId: string;
  catalog: MarketingCatalog;
  onBack: () => void;
  onReview: (b: Broadcast) => void;
}) {
  const [b, setB] = useState<Broadcast | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    getBroadcast(broadcastId, ctl.signal)
      .then(setB)
      .catch((e) => {
        if (!ctl.signal.aborted) setError(errorMessage(e, "Couldn’t load the broadcast."));
      });
    return () => ctl.abort();
  }, [broadcastId]);

  if (error) {
    return (
      <main className="flex flex-1 flex-col p-6">
        <Button variant="ghost" size="sm" className="self-start" onClick={onBack}>
          <ArrowLeftIcon className="size-3.5" />
          Broadcasts
        </Button>
        <p className="p-6 text-sm text-destructive">{error}</p>
      </main>
    );
  }
  if (!b) return <main className="flex-1" />;
  // Keyed by the status, so cancelling a schedule remounts the editor as
  // editable with the content as it was frozen.
  return <ComposerBody key={`${b.id}:${b.status}`} initial={b} catalog={catalog} onBack={onBack} onReview={onReview} onReloaded={setB} />;
}

function ComposerBody({
  initial,
  catalog,
  onBack,
  onReview,
  onReloaded,
}: {
  initial: Broadcast;
  catalog: MarketingCatalog;
  onBack: () => void;
  onReview: (b: Broadcast) => void;
  onReloaded: (b: Broadcast) => void;
}) {
  const toast = useToast();
  const [b, setB] = useState(initial);
  const [env, setEnv] = useState<Envelope>(() => envelopeOf(initial));
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [saveState, setSaveState] = useState<SaveState>({ state: "idle" });
  const [saved, setSaved] = useState<SavedBlock[]>([]);
  const [savedVersion, setSavedVersion] = useState(0);
  const [toSave, setToSave] = useState<Block[] | null>(null);
  const [size, setSize] = useState<{ bytes: number } | { error: string } | null>(null);
  const [docVersion, setDocVersion] = useState(0);
  const editor = useEmailEditor(initial.content);
  const editable = b.status === "draft";

  // ── saving ──
  // Saves run one after another on a queue. saveNow waits for every edit made
  // so far to be saved and rejects when one couldn't be, so Review and Send
  // test never act on an older copy of the email.
  const envRef = useRef(env);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const saving = useRef(false);
  const dirty = useRef(false);

  const saveOnce = useCallback(async () => {
    if (!dirty.current) return;
    saving.current = true;
    dirty.current = false;
    setSaveState({ state: "saving" });
    try {
      const out = await updateBroadcast(initial.id, { ...envRef.current, content: editor.document as unknown as Block[] });
      setB((prev) => ({ ...prev, ...out, content: undefined }));
      setSaveState({ state: "saved", at: out.updatedAt });
    } catch (e) {
      dirty.current = true;
      if (e instanceof HttpError && e.status === 409) {
        // It's no longer a draft (scheduled from another tab): show it as it is.
        try {
          onReloaded(await getBroadcast(initial.id));
        } catch {
          /* the message below says enough */
        }
      }
      const message = errorMessage(e, "Couldn’t save");
      setSaveState({ state: "error", message });
      throw new Error(`The email isn’t saved: ${message}`);
    } finally {
      saving.current = false;
    }
  }, [editor, initial.id, onReloaded]);

  const saveNow = useCallback((): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    // A failed save earlier in the queue doesn't stop this one: it saves the
    // latest edits, which include the ones that failed.
    const next = queue.current.catch(() => {}).then(saveOnce);
    queue.current = next;
    return next;
  }, [saveOnce]);

  // autosave saves in the background; a failure shows in the indicator.
  const autosave = useCallback(() => {
    saveNow().catch(() => {});
  }, [saveNow]);

  const scheduleSave = useCallback(() => {
    if (!editable) return;
    dirty.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(autosave, SAVE_DELAY);
  }, [editable, autosave]);

  const setField = <K extends keyof Envelope>(k: K, v: Envelope[K]) => {
    setEnv((e) => {
      const next = { ...e, [k]: v };
      envRef.current = next;
      return next;
    });
    scheduleSave();
  };

  // Save what's pending when leaving the composer, and warn before closing
  // the tab with an unsaved edit.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current || saving.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      if (dirty.current) autosave();
      blockSettings.close();
    };
  }, [autosave]);

  // ── saved blocks ──
  useEffect(() => {
    const ctl = new AbortController();
    listSavedBlocks(ctl.signal)
      .then((r) => setSaved(r.items))
      .catch(() => {});
    return () => ctl.abort();
  }, [savedVersion]);

  // ── the email's size, from ogen's own render ──
  useEffect(() => {
    const ctl = new AbortController();
    const t = setTimeout(() => {
      previewBroadcast(
        { id: initial.id, content: editor.document, subject: envRef.current.subject, previewText: envRef.current.previewText, topic: envRef.current.topic },
        ctl.signal,
      )
        .then((r) => setSize({ bytes: r.sizeBytes }))
        .catch((e) => {
          if (!ctl.signal.aborted) setSize({ error: ogenMessage(errorMessage(e, "Couldn’t render the email"), typeName) });
        });
    }, SIZE_DELAY);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [docVersion, env.subject, env.previewText, env.topic, editor, initial.id]);

  const onDocChange = () => {
    setDocVersion((v) => v + 1);
    scheduleSave();
  };

  const review = async () => {
    try {
      await saveNow();
    } catch (e) {
      toast(errorMessage(e, "The email isn’t saved."), { tone: "error" });
      return;
    }
    onReview(b);
  };

  const cancelSchedule = async () => {
    try {
      onReloaded(await cancelBroadcast(b.id));
      toast("Cancelled. It’s a draft again.");
    } catch (e) {
      toast(errorMessage(e, "Couldn’t cancel it."), { tone: "error" });
    }
  };

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex h-20 shrink-0 items-center justify-between gap-4 border-b border-border px-6">
        <div className="flex min-w-0 flex-col">
          <span className="flex items-center gap-1 text-xs text-tertiary-foreground">
            <span>Marketing</span>·
            <button type="button" className="cursor-pointer hover:text-foreground hover:underline" onClick={onBack}>
              Broadcasts
            </button>
          </span>
          <div className="flex min-w-0 items-center gap-3">
            <input
              aria-label="Broadcast name"
              value={env.name}
              onChange={(e) => setField("name", e.target.value)}
              readOnly={!editable}
              placeholder="Untitled broadcast"
              className="max-w-[40rem] min-w-[12ch] truncate bg-transparent font-display text-2xl leading-tight font-medium outline-none placeholder:text-tertiary-foreground focus:underline focus:decoration-quaternary"
              style={{ fieldSizing: "content" } as React.CSSProperties}
            />
            <StatusPill status={b.status} />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <SaveIndicator s={saveState} />
          <SendTestButton broadcast={b} beforeSend={saveNow} />
          <Button variant={editable ? "defaultInverted" : "outline"} size="sm" onClick={() => void review()}>
            {editable ? "Review and schedule" : "Review"}
          </Button>
        </div>
      </header>

      {!editable && (
        <div className="flex items-center gap-3 border-b border-border bg-sky-500/10 px-6 py-2.5 text-[13px]">
          <WarningCircleIcon className="size-4 shrink-0 text-sky-800" weight="bold" />
          {b.status === "scheduled" ? (
            <>
              <span>
                Scheduled for <strong>{fmtDateTime(b.scheduledAt)}</strong>. Its content is frozen; cancel the schedule to edit it.
              </span>
              <Button variant="outline" size="sm" className="ml-auto" onClick={() => void cancelSchedule()}>
                Cancel schedule
              </Button>
            </>
          ) : (
            <span>This broadcast has {b.status === "sending" ? "started sending" : "been sent"}, so it can’t be edited. Duplicate it to send it again.</span>
          )}
        </div>
      )}

      <div className="overflow-y-auto">
        <EnvelopeForm env={env} setField={setField} catalog={catalog} editable={editable} from={b.from} />

        <div className="flex items-center justify-between border-b border-border px-6">
          <div role="tablist" className="flex gap-6">
            {(
              [
                ["write", "Write"],
                ["preview", "Preview"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={mode === key}
                onClick={() => {
                  blockSettings.close();
                  setMode(key);
                }}
                className={cn(
                  "-mb-px cursor-pointer border-b-2 py-3 text-sm outline-none",
                  mode === key ? "border-foreground font-semibold text-foreground" : "border-transparent font-medium text-tertiary-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <SizeMeter size={size} />
        </div>

        <div className="flex min-h-[640px] bg-secondary">
          <div className={cn("min-w-0 flex-1 px-6 py-8", mode !== "write" && "hidden")}>
            <EmailEditor
              editor={editor}
              editable={editable}
              onChange={onDocChange}
              savedBlocks={saved}
              onSaveAsBlock={setToSave}
              footerTopic={topicName(catalog, env.topic)}
            />
          </div>
          {mode === "write" && <LibraryPanel editor={editor} editable={editable} saved={saved} onSavedChange={() => setSavedVersion((v) => v + 1)} />}
          {mode === "preview" && (
            <div className="min-w-0 flex-1">
              <Preview
                input={{ id: b.id, content: editor.document, subject: env.subject, previewText: env.previewText, topic: env.topic }}
                audienceId={env.audienceId}
              />
            </div>
          )}
        </div>
      </div>

      <SaveBlockDialog
        blocks={toSave}
        onClose={() => setToSave(null)}
        onSaved={(s) => {
          setSaved((all) => [s, ...all]);
          toast(`Saved “${s.name}”. It’s in / and the library.`);
        }}
      />
    </main>
  );
}

function SaveIndicator({ s }: { s: SaveState }) {
  if (s.state === "idle") return null;
  return (
    <span
      role="status"
      className={cn("mr-1 text-xs tabular-nums", s.state === "error" ? "text-destructive" : "text-tertiary-foreground")}
      title={s.state === "error" ? s.message : undefined}
    >
      {s.state === "saving" ? "Saving…" : s.state === "saved" ? `Saved ${fmtTime(s.at)}` : `Not saved: ${s.message}`}
    </span>
  );
}

function SizeMeter({ size }: { size: { bytes: number } | { error: string } | null }) {
  if (!size) return <span className="text-xs text-tertiary-foreground">Email size …</span>;
  if ("error" in size) {
    return (
      <span className="flex max-w-[50%] items-center gap-1.5 truncate text-xs text-amber-800" title={size.error}>
        <WarningCircleIcon className="size-3.5 shrink-0" weight="bold" />
        <span className="truncate">{size.error}</span>
      </span>
    );
  }
  const pct = Math.min(1, size.bytes / GMAIL_CLIP_BYTES);
  const tone = size.bytes > GMAIL_CLIP_BYTES ? "bg-destructive" : size.bytes >= WARN_BYTES ? "bg-amber-600" : "bg-foreground";
  return (
    <span className="flex items-center gap-2 text-xs text-tertiary-foreground">
      Email size
      <span className="h-1 w-12 bg-quaternary" aria-hidden>
        <span className={cn("block h-full", tone)} style={{ width: `${pct * 100}%` }} />
      </span>
      <span className={cn("tabular-nums", size.bytes >= WARN_BYTES && "font-medium text-amber-800")}>
        {fmtKB(size.bytes)} of Gmail’s 102 KB limit
      </span>
    </span>
  );
}

// EnvelopeForm is what goes around the email: subject, preview text, who it
// goes to as which topic, and who it's from.
function EnvelopeForm({
  env,
  setField,
  catalog,
  editable,
  from,
}: {
  env: Envelope;
  setField: <K extends keyof Envelope>(k: K, v: Envelope[K]) => void;
  catalog: MarketingCatalog;
  editable: boolean;
  from: string;
}) {
  const reach = useReach(env.audienceId, env.topic);
  const topics = catalog.topics.filter((t) => !t.archivedAt || t.key === env.topic);
  const lists = catalog.audiences.filter((a) => a.kind === "list");
  const segments = catalog.audiences.filter((a) => a.kind === "segment");
  const select = "h-10 w-full border-b border-quaternary bg-input px-3 text-[14px] font-medium outline-none focus:border-foreground disabled:opacity-60";

  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-3 border-b border-border bg-secondary/60 px-6 py-4 lg:grid-cols-[2fr_1fr_1fr]">
      <Field label="Subject" htmlFor="env-subject">
        <Input id="env-subject" value={env.subject} onChange={(e) => setField("subject", e.target.value)} disabled={!editable} placeholder="What’s new in Ogen" />
      </Field>
      <Field label="Audience" htmlFor="env-audience" hint={env.audienceId ? reach : undefined}>
        <select id="env-audience" className={select} value={env.audienceId} onChange={(e) => setField("audienceId", e.target.value)} disabled={!editable}>
          <option value="">Pick a list or segment</option>
          {segments.length > 0 && (
            <optgroup label="Segments">
              {segments.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </optgroup>
          )}
          {lists.length > 0 && (
            <optgroup label="Lists">
              {lists.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </optgroup>
          )}
          {env.audienceId && !catalog.audiences.some((a) => a.id === env.audienceId) && (
            <option value={env.audienceId}>{audienceName(catalog, env.audienceId)}</option>
          )}
        </select>
      </Field>
      <Field label="Send as topic" htmlFor="env-topic" hint="Only people with this topic on get it; the footer links to turning it off.">
        <select id="env-topic" className={select} value={env.topic} onChange={(e) => setField("topic", e.target.value)} disabled={!editable}>
          <option value="">Pick a topic</option>
          {topics.map((t) => (
            <option key={t.key} value={t.key}>
              {t.name}
              {t.archivedAt ? " (archived)" : ""}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Preview text" htmlFor="env-preview" hint="The line inboxes show after the subject.">
        <Input
          id="env-preview"
          value={env.previewText}
          onChange={(e) => setField("previewText", e.target.value)}
          disabled={!editable}
          placeholder="Write once, adapt everywhere, and three more things that shipped"
        />
      </Field>
      <Field label="From" htmlFor="env-from" hint={from ? `Sent as ${from}` : "Empty uses the sender’s own name."}>
        <Input id="env-from" value={env.fromName} onChange={(e) => setField("fromName", e.target.value)} disabled={!editable} placeholder="Ogen" />
      </Field>
      <div className="grid grid-cols-[1fr_8rem] gap-4">
        <Field label="Reply-to" htmlFor="env-reply" hint="Empty uses ogen’s.">
          <Input id="env-reply" type="email" value={env.replyTo} onChange={(e) => setField("replyTo", e.target.value)} disabled={!editable} placeholder="hello@getogen.com" />
        </Field>
        <Field label="Label" htmlFor="env-label">
          <Input id="env-label" list="broadcast-labels" value={env.label} onChange={(e) => setField("label", e.target.value)} disabled={!editable} placeholder="Changelog" />
          <datalist id="broadcast-labels">
            {LABELS.map((l) => (
              <option key={l} value={l} />
            ))}
          </datalist>
        </Field>
      </div>
    </div>
  );
}

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="truncate text-[12px] leading-4 text-tertiary-foreground" title={hint}>{hint}</p>}
    </div>
  );
}

// useReach is how many of the audience the topic reaches now.
function useReach(audienceId: string, topic: string): string | undefined {
  const [text, setText] = useState<string | undefined>();
  useEffect(() => {
    if (!audienceId) return;
    const ctl = new AbortController();
    previewAudience({ audienceId }, ctl.signal)
      .then((p) => {
        const reach = topic ? p.topics.find((t) => t.key === topic)?.reach : undefined;
        setText(reach !== undefined ? `${fmtCount(reach)} of ${fmtCount(p.count)} reachable as this topic` : `${fmtCount(p.count)} contacts`);
      })
      .catch(() => setText(undefined));
    return () => ctl.abort();
  }, [audienceId, topic]);
  return audienceId ? text : undefined;
}
