"use client";

import { useCallback, useEffect, useState } from "react";
import { PencilSimpleIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { createTemplate, deleteTemplate, errorMessage, listTemplates, updateTemplate } from "../api";
import type { ReplyTemplate } from "../types";

// useTemplates loads the shared reply templates; reload after an edit.
export function useTemplates() {
  const [templates, setTemplates] = useState<ReplyTemplate[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    listTemplates(controller.signal)
      .then(setTemplates)
      .catch(() => {});
    return () => controller.abort();
  }, [version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { templates, reload };
}

// TemplatesPopover lists the templates to insert, filtered as you type.
export function TemplatesPopover({
  open,
  onOpenChange,
  templates,
  onPick,
  onManage,
  trigger,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  templates: ReplyTemplate[];
  onPick: (t: ReplyTemplate) => void;
  onManage: () => void;
  trigger: React.ReactNode;
}) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const shown = templates.filter((t) => `${t.title} ${t.body}`.toLowerCase().includes(q.trim().toLowerCase()));
  const pick = (t: ReplyTemplate | undefined) => {
    if (!t) return;
    onPick(t);
    setQ("");
    onOpenChange(false);
  };
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-96 p-2">
        <Input
          autoFocus
          inputSize="sm"
          value={q}
          placeholder="Search templates"
          aria-label="Search templates"
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => Math.min(i + 1, shown.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              pick(shown[active]);
            }
          }}
        />
        <ul role="listbox" aria-label="Templates" className="mt-2 max-h-64 overflow-y-auto">
          {shown.map((t, i) => (
            <li key={t.id}>
              <button
                type="button"
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(t)}
                className={`w-full cursor-pointer rounded-[3px] px-2 py-1.5 text-left ${i === active ? "bg-secondary" : ""}`}
              >
                <span className="block text-sm font-medium">{t.title}</span>
                <span className="block truncate text-xs text-tertiary-foreground">{t.body}</span>
              </button>
            </li>
          ))}
          {shown.length === 0 && <li className="px-2 py-1.5 text-sm text-tertiary-foreground">No templates match.</li>}
        </ul>
        <div className="mt-1 border-t border-border pt-1">
          <button
            type="button"
            onClick={() => {
              onOpenChange(false);
              onManage();
            }}
            className="w-full cursor-pointer px-2 py-1.5 text-left text-xs text-secondary-foreground hover:text-foreground"
          >
            Manage templates
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

type Draft = { id: string | null; title: string; body: string; position: number };

// ManageTemplatesDialog adds, edits and deletes the shared templates.
export function ManageTemplatesDialog({
  open,
  onOpenChange,
  templates,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  templates: ReplyTemplate[];
  onChanged: () => void;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      if (draft.id) await updateTemplate(draft.id, { title: draft.title, body: draft.body, position: draft.position });
      else await createTemplate({ title: draft.title, body: draft.body });
      toast(draft.id ? "Template saved." : "Template added.");
      setDraft(null);
      onChanged();
    } catch (e) {
      setError(errorMessage(e, "Couldn’t save the template."));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (t: ReplyTemplate) => {
    if (!window.confirm(`Delete the template “${t.title}”?`)) return;
    try {
      await deleteTemplate(t.id);
      toast("Template deleted.");
      onChanged();
    } catch (e) {
      toast(errorMessage(e, "Couldn’t delete the template."), { tone: "error" });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setDraft(null);
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Reply templates</DialogTitle>
          <DialogDescription>
            Shared by every admin. {"{first_name}"} (the tester’s), {"{display_id}"} and {"{workspace}"} are filled in when
            you insert one.
          </DialogDescription>
        </DialogHeader>
        {draft ? (
          <div className="space-y-3">
            <Input
              autoFocus
              inputSize="sm"
              maxLength={60}
              placeholder="Title"
              aria-label="Title"
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
            <Textarea
              rows={5}
              maxLength={2000}
              placeholder="Hi {first_name}, …"
              aria-label="Body"
              value={draft.body}
              onChange={(e) => setDraft({ ...draft, body: e.target.value })}
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setDraft(null)} disabled={busy}>
                Cancel
              </Button>
              <Button
                variant="defaultInverted"
                size="sm"
                onClick={save}
                disabled={busy || !draft.title.trim() || !draft.body.trim()}
              >
                {busy ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-[3px] border border-border">
              {templates.map((t) => (
                <li key={t.id} className="flex items-start gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{t.title}</p>
                    <p className="line-clamp-2 text-xs text-tertiary-foreground">{t.body}</p>
                  </div>
                  <Button
                    variant="ghost"
                    size="smIcon"
                    aria-label={`Edit ${t.title}`}
                    onClick={() => setDraft({ id: t.id, title: t.title, body: t.body, position: t.position })}
                  >
                    <PencilSimpleIcon className="size-4" />
                  </Button>
                  <Button variant="ghost" size="smIcon" aria-label={`Delete ${t.title}`} onClick={() => void remove(t)}>
                    <TrashIcon className="size-4" />
                  </Button>
                </li>
              ))}
              {templates.length === 0 && <li className="px-3 py-2 text-sm text-tertiary-foreground">No templates yet.</li>}
            </ul>
            <div>
              <Button variant="outline" size="sm" onClick={() => setDraft({ id: null, title: "", body: "", position: 0 })}>
                <PlusIcon className="size-3.5" />
                New template
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
