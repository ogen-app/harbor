"use client";

import { useEffect, useState } from "react";
import { LockIcon, PencilSimpleIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/components/auth/AuthProvider";
import { cn } from "@/lib/utils";
import { editMessage, errorMessage } from "../api";
import { MAX_MESSAGE, STATUS_LABEL, dateTime, rejectReasonLabel } from "../labels";
import { adminName, useAdmins } from "../useLookups";
import type { FeedbackEvent, FeedbackStatus, Message, TimelineEntry } from "../types";

// Ogen lets an author edit a reply or note within this long.
const EDIT_WINDOW_MS = 5 * 60 * 1000;

function actorName(e: FeedbackEvent): string {
  if (e.actor.kind === "linear") return "Linear";
  if (e.actor.kind === "system") return "Ogen";
  return e.actor.name || e.actor.email || "An admin";
}

function status(s: string): string {
  return STATUS_LABEL[s as FeedbackStatus] ?? s;
}

// eventText words an event as one grey line.
function eventText(e: FeedbackEvent, admins: { email: string; name: string }[]): string {
  const who = actorName(e);
  const d = e.details ?? {};
  switch (e.kind) {
    case "status":
      if (e.toStatus === "rejected" && e.reason) return `${who} rejected it: ${rejectReasonLabel(e.reason)}`;
      return e.fromStatus ? `${who} moved it from ${status(e.fromStatus)} to ${status(e.toStatus)}` : `${who} set it to ${status(e.toStatus)}`;
    case "assigned": {
      const email = typeof d.assignee_email === "string" ? d.assignee_email : "";
      return email ? `${who} assigned it to ${adminName(admins, email)}` : `${who} unassigned it`;
    }
    case "tagged": {
      const tags = Array.isArray(d.tags) ? d.tags.map(String) : [];
      return tags.length ? `${who} set the tags: ${tags.join(", ")}` : `${who} removed the tags`;
    }
    case "issue_linked":
      return `${who} linked ${String(d.key ?? "a Linear issue")}`;
    case "issue_unlinked":
      return `${who} unlinked ${String(d.key ?? "a Linear issue")}`;
    case "message_edited":
      return `${who} edited a message`;
    default:
      return `${who}: ${e.kind}`;
  }
}

function EventLine({ text, at }: { text: string; at: string }) {
  return (
    <li className="flex items-center gap-2.5 px-1 text-xs text-tertiary-foreground">
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-quaternary" />
      <span className="min-w-0 flex-1">{text}</span>
      <time dateTime={at} className="shrink-0 tabular-nums">
        {dateTime(at)}
      </time>
    </li>
  );
}

function Bubble({ message, onEdited }: { message: Message; onEdited: () => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(message.body);
  const [busy, setBusy] = useState(false);
  const deadline = new Date(message.createdAt).getTime() + EDIT_WINDOW_MS;
  const [open, setOpen] = useState(() => Date.now() < deadline);
  // Close the window when it runs out, so the pencil goes with it.
  useEffect(() => {
    const left = deadline - Date.now();
    if (left <= 0) return;
    const t = window.setTimeout(() => setOpen(false), left);
    return () => window.clearTimeout(t);
  }, [deadline]);
  const editable = user?.email === message.authorEmail && open;

  // startEdit drafts from the message as it is now, which a refetch may have
  // changed since this bubble mounted.
  const startEdit = () => {
    if (Date.now() >= deadline) {
      setOpen(false);
      toast("The 5 minutes to edit this have passed.", { tone: "error" });
      return;
    }
    setBody(message.body);
    setEditing(true);
  };

  const save = async () => {
    setBusy(true);
    try {
      await editMessage(message.id, body.trim());
      setEditing(false);
      toast("Message edited.");
      onEdited();
    } catch (e) {
      toast(errorMessage(e, "Couldn’t edit the message."), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <li
      className={cn(
        "group rounded-lg border px-4 py-3",
        message.internal ? "border-dashed border-amber-500/60 bg-amber-50/60" : "border-border bg-primary",
      )}
    >
      <div className="mb-1.5 flex items-center gap-2 text-xs">
        <span className="font-semibold text-foreground">{message.authorName || message.authorEmail}</span>
        {message.internal ? (
          <span className="inline-flex items-center gap-1 text-amber-700">
            <LockIcon className="size-3" />
            Internal note
          </span>
        ) : (
          <span className="text-tertiary-foreground">Sent to tester{message.authorLabel ? ` as “${message.authorLabel}”` : ""}</span>
        )}
        <span className="ml-auto flex items-center gap-2 text-tertiary-foreground">
          {message.editedAt && <span>edited</span>}
          <time dateTime={message.createdAt}>{dateTime(message.createdAt)}</time>
          {editable && !editing && (
            <button
              type="button"
              onClick={startEdit}
              aria-label="Edit"
              className="cursor-pointer opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
            >
              <PencilSimpleIcon className="size-3.5" />
            </button>
          )}
        </span>
      </div>
      {editing ? (
        <div className="space-y-2">
          <Textarea rows={3} value={body} maxLength={MAX_MESSAGE} onChange={(e) => setBody(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="defaultInverted" size="sm" onClick={save} disabled={busy || !body.trim()}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-sm leading-6 whitespace-pre-wrap text-foreground">{message.body}</p>
      )}
    </li>
  );
}

// Conversation is the item's timeline: what happened as grey lines, replies
// to the tester as white bubbles and internal notes as dashed amber ones.
export function Conversation({
  timeline,
  receivedAt,
  testerName,
  onChanged,
}: {
  timeline: TimelineEntry[];
  receivedAt: string;
  testerName: string;
  onChanged: () => void;
}) {
  const admins = useAdmins();
  return (
    <ol className="space-y-3">
      <EventLine text={`Received from ${testerName}`} at={receivedAt} />
      {timeline.map((e, i) =>
        e.message ? (
          <Bubble key={e.message.id} message={e.message} onEdited={onChanged} />
        ) : e.event ? (
          <EventLine key={e.event.id || i} text={eventText(e.event, admins)} at={e.event.createdAt} />
        ) : null,
      )}
    </ol>
  );
}
