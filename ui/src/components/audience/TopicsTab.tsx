"use client";

import { useState } from "react";
import { PlusIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { Card, Unavailable } from "@/components/feedback/bits";
import { cn } from "@/lib/utils";
import { archiveTopic, createTopic, errorMessage, updateTopic } from "./api";
import { fmtCount, topicKey } from "./labels";
import type { Topic } from "./types";
import type { AudienceData } from "./useCatalog";

const GRID = "grid grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_6rem_minmax(0,1fr)_5rem_10rem] items-center gap-4";

// TopicsTab lists what people subscribe to, and what a broadcast is sent
// "as". A topic's key and its default for new contacts are fixed once made.
export function TopicsTab({ data }: { data: AudienceData }) {
  const toast = useToast();
  const [editing, setEditing] = useState<Topic | "new" | null>(null);
  const [archiving, setArchiving] = useState<string | null>(null);
  const topics = data.catalog.topics;

  const archive = async (t: Topic) => {
    try {
      await archiveTopic(t.key);
      toast(`Archived ${t.name}.`);
      data.reload();
    } catch (e) {
      toast(errorMessage(e, "Couldn’t archive the topic."), { tone: "error" });
    } finally {
      setArchiving(null);
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
        <div>
          <h2 className="text-sm font-medium text-foreground">Topics</h2>
          <p className="text-xs text-tertiary-foreground">
            What people subscribe to, and what a broadcast is sent as. Each send checks its topic.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setEditing("new")} disabled={!data.available}>
          <PlusIcon className="size-3.5" />
          New topic
        </Button>
      </div>

      {data.loading && topics.length === 0 ? (
        <p className="p-6 text-sm text-tertiary-foreground">Loading…</p>
      ) : !data.available ? (
        <Unavailable error={data.error ?? undefined} />
      ) : topics.length === 0 ? (
        <p className="p-6 text-sm text-tertiary-foreground">No topics yet.</p>
      ) : (
        <div role="table" aria-label="Topics" className="divide-y divide-border overflow-x-auto">
          <div role="row" className={cn(GRID, "px-6 py-2.5 text-xs font-semibold tracking-wide text-tertiary-foreground uppercase")}>
            <span>Topic</span>
            <span>Default for new contacts</span>
            <span className="text-right">Subscribed</span>
            <span>Used by</span>
            <span>Status</span>
            <span />
          </div>
          {topics.map((t) => (
            <div key={t.key} role="row" className={cn(GRID, "px-6 py-3 text-sm", t.archivedAt && "opacity-60")}>
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-foreground">{t.name}</span>
                <span className="truncate text-xs text-tertiary-foreground">{t.description || t.key}</span>
              </span>
              <span className="text-secondary-foreground">{t.subscribeNew ? "On" : "Off (opt-in)"}</span>
              <span className="text-right tabular-nums">{fmtCount(t.reach)}</span>
              <span className="text-tertiary-foreground" title="Broadcasts and journeys will show here once they exist.">
                —
              </span>
              <span className="text-secondary-foreground">{t.archivedAt ? "Archived" : "Live"}</span>
              <span className="flex justify-end gap-1">
                {archiving === t.key ? (
                  <>
                    <Button variant="ghost" size="sm" onClick={() => setArchiving(null)}>
                      Keep
                    </Button>
                    <Button variant="destructiveInverted" size="sm" onClick={() => void archive(t)}>
                      Archive
                    </Button>
                  </>
                ) : (
                  !t.archivedAt && (
                    <>
                      <Button variant="ghost" size="sm" onClick={() => setEditing(t)}>
                        Edit
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setArchiving(t.key)} title="Hide it from preferences and stop sends that name it">
                        Archive
                      </Button>
                    </>
                  )
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      <TopicDialog
        topic={editing}
        onClose={() => setEditing(null)}
        onSaved={(t, created) => {
          toast(created ? `Created ${t.name}.` : `Saved ${t.name}.`);
          data.reload();
        }}
      />
    </Card>
  );
}

function TopicDialog({
  topic,
  onClose,
  onSaved,
}: {
  topic: Topic | "new" | null;
  onClose: () => void;
  onSaved: (t: Topic, created: boolean) => void;
}) {
  const creating = topic === "new";
  const existing = topic && topic !== "new" ? topic : null;
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyTouched, setKeyTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [subscribeNew, setSubscribeNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shownFor, setShownFor] = useState<Topic | "new" | null>(null);

  // Fill the form when the dialog opens for a topic.
  if (topic !== shownFor) {
    setShownFor(topic);
    setName(existing?.name ?? "");
    setKey(existing?.key ?? "");
    setKeyTouched(false);
    setDescription(existing?.description ?? "");
    setSubscribeNew(existing?.subscribeNew ?? false);
    setError(null);
  }

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const t = creating
        ? await createTopic({ key, name: name.trim(), description: description.trim(), subscribeNew })
        : await updateTopic(existing!.key, { name: name.trim(), description: description.trim(), position: existing!.position });
      onSaved(t, creating);
      onClose();
    } catch (e) {
      setError(errorMessage(e, "Couldn’t save the topic."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={topic !== null} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{creating ? "New topic" : `Edit ${existing?.name ?? "topic"}`}</DialogTitle>
          <DialogDescription>
            People turn topics on and off on their email preferences page and in the app.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="topic-name">Name</Label>
            <Input
              id="topic-name"
              value={name}
              autoFocus
              placeholder="Product updates"
              onChange={(e) => {
                setName(e.target.value);
                if (creating && !keyTouched) setKey(topicKey(e.target.value));
              }}
            />
          </div>
          {creating && (
            <div className="space-y-1.5">
              <Label htmlFor="topic-key">Key</Label>
              <Input
                id="topic-key"
                value={key}
                onChange={(e) => {
                  setKey(e.target.value);
                  setKeyTouched(true);
                }}
                placeholder="product_updates"
              />
              <p className="text-xs text-tertiary-foreground">
                What sends and links use to name the topic: lowercase letters, digits and underscores. It can’t change later.
              </p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="topic-description">Description</Label>
            <Textarea
              id="topic-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Changelog and launches"
              rows={2}
            />
            <p className="text-xs text-tertiary-foreground">Shown under the topic on the preferences page.</p>
          </div>
          <div className="flex items-start gap-3">
            <div className="flex-1">
              <div className="text-sm text-foreground">On for new contacts</div>
              <p className="text-xs text-tertiary-foreground">
                {creating
                  ? "Off makes it opt-in. This can’t change later: it would subscribe or unsubscribe everyone who never chose."
                  : "Fixed when the topic was made."}
              </p>
            </div>
            <Switch checked={subscribeNew} onChange={setSubscribeNew} disabled={!creating} label="On for new contacts" />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="defaultInverted" size="sm" disabled={saving || !name.trim() || (creating && !key)}>
              {saving ? "Saving…" : creating ? "Create topic" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
