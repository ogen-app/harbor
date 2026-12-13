"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Loader } from "@/components/ui/loader";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { HttpError } from "@/components/pnl/format";
import { errorMessage, getSettings, updateSettings } from "./api";
import { PROMPT_LABEL } from "./labels";
import type { FeedbackSettings } from "./types";
import { LinearSettings } from "./linear/LinearSettings";

const PROMPT_KEYS = ["first_post", "first_campaign", "day_14"];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 border-b border-border py-5 first:pt-0 last:border-b-0">
      <h3 className="text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm text-foreground">{label}</p>
        {hint && <p className="text-xs text-tertiary-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

// fieldOf guesses which field a 422 from Ogen is about, from its message
// ("sign_as: must contain …").
function fieldOf(message: string): "retention" | "signAs" | "" {
  if (/retention/i.test(message)) return "retention";
  if (/sign_as|sign as/i.test(message)) return "signAs";
  return "";
}

// SettingsDrawer edits the feedback settings: the prompts, Assistant thumbs,
// attachment retention and the reply signature. Saved whole.
export function SettingsDrawer({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const toast = useToast();
  const [settings, setSettings] = useState<FeedbackSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ field: string; message: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    // Drop the last draft: only what this read returns may be saved, so an old
    // copy can't overwrite another admin's changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSettings(null);
    setError(null);
    setLoadError(null);
    getSettings(controller.signal)
      .then(setSettings)
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setLoadError(errorMessage(e, "Couldn’t load the settings."));
      });
    return () => controller.abort();
  }, [open]);

  const set = (patch: Partial<FeedbackSettings>) => setSettings((s) => (s ? { ...s, ...patch } : s));
  const signAsOk = settings ? settings.signAs.includes("{first_name}") : true;
  const retention = settings?.attachmentRetentionDays ?? 0;
  const retentionOk = retention >= 30 && retention <= 365;

  const save = async () => {
    if (!settings) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await updateSettings(settings);
      setSettings(saved);
      toast("Feedback settings saved.");
      onOpenChange(false);
    } catch (e) {
      const message = errorMessage(e, "Couldn’t save the settings.");
      setError({ field: e instanceof HttpError && e.status === 422 ? fieldOf(message) : "", message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Feedback settings</DrawerTitle>
          <DrawerDescription>How testers send feedback, and how your replies reach them.</DrawerDescription>
        </DrawerHeader>
        <DrawerBody>
          {loadError ? (
            <p className="text-sm text-destructive">{loadError}</p>
          ) : !settings ? (
            <div className="flex items-center gap-2 text-sm text-tertiary-foreground">
              <Loader className="size-4" />
              Loading…
            </div>
          ) : (
            <>
              <Section title="Who can send">
                <p className="text-sm text-secondary-foreground">
                  Everyone signed in to Ogen can send feedback, on any tier.
                </p>
              </Section>
              <Section title="Prompts">
                {PROMPT_KEYS.map((k) => (
                  <Row key={k} label={PROMPT_LABEL[k] ?? k} hint="A one-tap question in the app">
                    <Switch
                      label={PROMPT_LABEL[k] ?? k}
                      checked={settings.prompts[k] ?? false}
                      onChange={(v) => set({ prompts: { ...settings.prompts, [k]: v } })}
                    />
                  </Row>
                ))}
                <Row label="Assistant thumbs" hint="Thumbs up and down under each Assistant answer">
                  <Switch
                    label="Assistant thumbs"
                    checked={settings.assistantThumbs}
                    onChange={(v) => set({ assistantThumbs: v })}
                  />
                </Row>
              </Section>
              <Section title="Attachments">
                <Row label="Keep attachments for" hint="Then they’re deleted; the item stays. 30 to 365 days.">
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      inputSize="sm"
                      min={30}
                      max={365}
                      className="w-24 text-right"
                      aria-invalid={!retentionOk || error?.field === "retention"}
                      value={String(settings.attachmentRetentionDays)}
                      onChange={(e) => set({ attachmentRetentionDays: Number(e.target.value) || 0 })}
                    />
                    <span className="text-sm text-tertiary-foreground">days</span>
                  </div>
                </Row>
                {error?.field === "retention" && <p className="text-xs text-destructive">{error.message}</p>}
              </Section>
              <Section title="Replies">
                <div className="space-y-1.5">
                  <label htmlFor="sign-as" className="text-sm text-foreground">
                    Sign replies as
                  </label>
                  <Input
                    id="sign-as"
                    inputSize="sm"
                    maxLength={60}
                    aria-invalid={!signAsOk || error?.field === "signAs"}
                    value={settings.signAs}
                    onChange={(e) => set({ signAs: e.target.value })}
                  />
                  <p className="text-xs text-tertiary-foreground">
                    {"{first_name}"} here is the first name of the admin who replies, e.g. “Ira · Ogen team”.
                  </p>
                  {!signAsOk && <p className="text-xs text-destructive">Must contain {"{first_name}"}.</p>}
                  {error?.field === "signAs" && <p className="text-xs text-destructive">{error.message}</p>}
                </div>
              </Section>
              {error && !error.field && <p className="pt-2 text-sm text-destructive">{error.message}</p>}
              <LinearSettings />
            </>
          )}
        </DrawerBody>
        <DrawerFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="defaultInverted"
            onClick={save}
            disabled={!settings || saving || !signAsOk || !retentionOk}
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
