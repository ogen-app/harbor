"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { LockIcon, NoteIcon, PaperPlaneTiltIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/components/auth/AuthProvider";
import { cn } from "@/lib/utils";
import { addMessage, errorMessage } from "../api";
import { MAX_MESSAGE, REJECT_REASONS, STATUS_LABEL, fillTemplate, firstName } from "../labels";
import { refreshFeedbackCounts } from "../useFeedbackCounts";
import { ManageTemplatesDialog, TemplatesPopover, useTemplates } from "./Templates";
import type { FeedbackStatus, FeedbackSummary, RejectReason, ReplyTemplate } from "../types";

export type ComposerMode = "reply" | "note";

export interface ComposerHandle {
  focus: (mode: ComposerMode) => void;
}

// The statuses a message can move the item to as it's sent. Duplicate needs
// an original, so it's only in the status menu.
const NEXT: Exclude<FeedbackStatus, "new" | "duplicate">[] = ["in_review", "backlog", "in_development", "done", "rejected"];

// Composer writes a reply to the tester or an internal note, and can move the
// item in the same write. There's no "ask the tester": testers can't reply.
export const Composer = forwardRef<
  ComposerHandle,
  // openWith is the mode the page was opened to write in (?compose=), focused
  // as the composer mounts.
  { item: FeedbackSummary; signAs: string; onSent: () => void; openWith?: ComposerMode | null }
>(function Composer({ item, signAs, onSent, openWith }, ref) {
  const toast = useToast();
  const { user } = useAuth();
  const { templates, reload } = useTemplates();
  const [mode, setMode] = useState<ComposerMode>(openWith ?? "reply");
  const [body, setBody] = useState("");
  const [next, setNext] = useState<"" | (typeof NEXT)[number]>("");
  const [reason, setReason] = useState<RejectReason | "">("");
  const [busy, setBusy] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  // In flight, as a ref so a second Cmd+Enter in the same tick sees it.
  const sending = useRef(false);

  useEffect(() => {
    if (openWith) area.current?.focus();
  }, [openWith]);

  useImperativeHandle(ref, () => ({
    focus: (m) => {
      setMode(m);
      window.setTimeout(() => area.current?.focus(), 0);
    },
  }));

  const testerFirst = firstName(item.tester.name, item.tester.email);
  const note = mode === "note";
  const signed = signAs ? signAs.replaceAll("{first_name}", firstName(user?.name ?? "", user?.email ?? "")) : "";

  // insert puts a template at the cursor, its variables filled from the item.
  const insert = (t: ReplyTemplate) => {
    const text = fillTemplate(t.body, { firstName: testerFirst, displayId: item.displayId, workspace: item.workspace.name });
    const el = area.current;
    const at = el ? el.selectionStart : body.length;
    const end = el ? el.selectionEnd : body.length;
    // A "/" typed to open the list is replaced by the template.
    const start = at > 0 && body[at - 1] === "/" ? at - 1 : at;
    const nextBody = body.slice(0, start) + text + body.slice(end);
    setBody(nextBody.slice(0, MAX_MESSAGE));
    window.setTimeout(() => {
      el?.focus();
      el?.setSelectionRange(start + text.length, start + text.length);
    }, 0);
  };

  const send = async () => {
    const text = body.trim();
    if (sending.current || !text || (next === "rejected" && !reason)) return;
    sending.current = true;
    setBusy(true);
    try {
      await addMessage(item.id, {
        body: text,
        internal: note,
        nextStatus: next || undefined,
        reason: next === "rejected" ? reason : undefined,
        notify: true,
      });
      setBody("");
      setNext("");
      setReason("");
      toast(note ? "Note added." : `Sent to ${testerFirst || "the tester"}.`);
      onSent();
      if (next) void refreshFeedbackCounts();
    } catch (e) {
      toast(errorMessage(e, "Couldn’t send."), { tone: "error" });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <div className={cn("rounded-lg border", note ? "border-dashed border-amber-500/60 bg-amber-50/40" : "border-border")}>
      <div role="tablist" className="flex gap-4 border-b border-border px-4">
        {(["reply", "note"] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
            className={cn(
              "-mb-px flex cursor-pointer items-center gap-1.5 border-b-2 py-2 text-sm outline-none",
              mode === m ? "border-foreground font-semibold" : "border-transparent text-tertiary-foreground hover:text-secondary-foreground",
            )}
          >
            {m === "reply" ? <PaperPlaneTiltIcon className="size-3.5" /> : <NoteIcon className="size-3.5" />}
            {m === "reply" ? `Reply to ${testerFirst || "the tester"}` : "Internal note"}
          </button>
        ))}
      </div>
      <div className="p-3">
        <Textarea
          ref={area}
          rows={4}
          value={body}
          readOnly={busy}
          maxLength={MAX_MESSAGE}
          aria-label={note ? "Internal note" : "Reply"}
          placeholder={note ? "Only Harbor admins see this." : "Write to the tester. Type / for a template."}
          className="bg-transparent"
          onChange={(e) => {
            const v = e.target.value;
            setBody(v);
            // "/" at the start of the field or after a space opens templates.
            const at = e.target.selectionStart;
            if (v[at - 1] === "/" && (at === 1 || /\s/.test(v[at - 2] ?? ""))) setTemplatesOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void send();
            }
          }}
        />
        {note && (
          <p className="mt-1 flex items-center gap-1 px-1 text-xs text-amber-700">
            <LockIcon className="size-3" />
            Only Harbor admins see this.
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <TemplatesPopover
            open={templatesOpen}
            onOpenChange={setTemplatesOpen}
            templates={templates}
            onPick={insert}
            onManage={() => setManageOpen(true)}
            trigger={
              <Button variant="outline" size="sm">
                Templates
              </Button>
            }
          />
          <label className="flex items-center gap-2 text-xs text-tertiary-foreground">
            After sending
            <select
              value={next}
              onChange={(e) => setNext(e.target.value as typeof next)}
              className="h-8 rounded-none border-b border-quaternary bg-input px-2 text-sm text-foreground outline-none focus:border-foreground"
            >
              <option value="">Keep {STATUS_LABEL[item.status]}</option>
              {NEXT.filter((s) => s !== item.status).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          {next === "rejected" && (
            <label className="flex items-center gap-2 text-xs text-tertiary-foreground">
              Reason
              <select
                value={reason}
                onChange={(e) => setReason(e.target.value as RejectReason | "")}
                className="h-8 rounded-none border-b border-quaternary bg-input px-2 text-sm text-foreground outline-none focus:border-foreground"
              >
                <option value="">Pick one</option>
                {REJECT_REASONS.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <span className="ml-auto text-xs text-tertiary-foreground">
            {!note && signed && <>signed as {signed} · </>}
            {body.length.toLocaleString()} / {MAX_MESSAGE.toLocaleString()}
          </span>
          <Button
            variant="defaultInverted"
            size="sm"
            onClick={() => void send()}
            disabled={busy || !body.trim() || (next === "rejected" && !reason)}
          >
            {busy ? "Sending…" : note ? "Add note" : "Send to tester"}
          </Button>
        </div>
      </div>
      <ManageTemplatesDialog open={manageOpen} onOpenChange={setManageOpen} templates={templates} onChanged={reload} />
    </div>
  );
});
