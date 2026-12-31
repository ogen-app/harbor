"use client";

import { useRef, useState } from "react";
import { CheckIcon, FileCsvIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { commitImport, errorMessage, prepareImport, reviewImport } from "./api";
import { isStaticList } from "./bits";
import { CONSENT_METHOD_LABEL, downloadCSV, fmtCount, plural } from "./labels";
import type { ImportMapping, ImportPreparation, ImportReview } from "./types";
import type { AudienceData } from "./useCatalog";

const MAX_BYTES = 10 * 1024 * 1024;

const STEPS = ["Upload", "Map columns", "Consent", "Review"] as const;

const PROBLEM_LABEL: Record<string, string> = {
  invalid_email: "Not a valid address",
  missing_email: "No address",
  duplicate: "Repeats an earlier row",
};

const selectClass =
  "h-10 w-full cursor-pointer border-b border-quaternary bg-input px-3 text-sm outline-none focus-visible:border-foreground";

// listTarget is where the imported contacts go: no list, an existing static
// list, or a new list by name.
type ListTarget = { kind: "none" } | { kind: "existing"; id: string } | { kind: "new"; name: string };

function baseName(file: File): string {
  return file.name.replace(/\.csv$/i, "").replace(/[-_]+/g, " ").trim();
}

// ImportDialog adds people outside Ogen from a CSV in four steps: upload, map
// columns, consent, review. Ogen keeps nothing between steps, so each call
// sends the file again.
export function ImportDialog({
  open,
  onOpenChange,
  data,
  onImported,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  data: AudienceData;
  onImported: (listId: string) => void;
}) {
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [prep, setPrep] = useState<ImportPreparation | null>(null);
  const [mapping, setMapping] = useState<ImportMapping>({ emailColumn: -1, nameColumn: -1 });
  const [method, setMethod] = useState("form");
  const [statement, setStatement] = useState("");
  const [topics, setTopics] = useState<string[]>([]);
  const [list, setList] = useState<ListTarget>({ kind: "none" });
  const [confirm, setConfirm] = useState(true);
  const [review, setReview] = useState<ImportReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const activeTopics = data.catalog.topics.filter((t) => !t.archivedAt);
  const staticLists = data.catalog.lists.filter(isStaticList);

  const reset = () => {
    setStep(0);
    setFile(null);
    setPrep(null);
    setMapping({ emailColumn: -1, nameColumn: -1 });
    setMethod("form");
    setStatement("");
    setTopics([]);
    setList({ kind: "none" });
    setConfirm(true);
    setReview(null);
    setError(null);
  };

  const close = (v: boolean) => {
    if (busy) return;
    onOpenChange(v);
    if (!v) reset();
  };

  const pick = async (f: File) => {
    setError(null);
    if (f.size > MAX_BYTES) {
      setError("The file is over 10 MB. Split it and import the parts.");
      return;
    }
    setBusy(true);
    try {
      const p = await prepareImport(f);
      setFile(f);
      setPrep(p);
      setMapping(p.suggestedMapping);
      setTopics(activeTopics.filter((t) => t.subscribeNew).map((t) => t.key));
      setList({ kind: "new", name: baseName(f) });
      setStep(1);
    } catch (e) {
      setError(errorMessage(e, "Couldn’t read the file."));
    } finally {
      setBusy(false);
    }
  };

  const toReview = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      setReview(await reviewImport(file, mapping));
      setStep(3);
    } catch (e) {
      setError(errorMessage(e, "Couldn’t check the file."));
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const r = await commitImport(file, {
        mapping,
        consent: { method, statement: statement.trim() },
        topics,
        listId: list.kind === "existing" ? list.id : "",
        newListName: list.kind === "new" ? list.name.trim() : "",
        skipConfirmation: !confirm,
      });
      toast(
        `Imported ${plural(r.created, "contact")}` +
          (r.confirmationsSent > 0 ? ` and sent ${plural(r.confirmationsSent, "confirmation")}` : "") +
          (r.existing > 0 ? `; ${fmtCount(r.existing)} were already contacts` : "") +
          ".",
      );
      onImported(r.listId);
      onOpenChange(false);
      reset();
    } catch (e) {
      setError(errorMessage(e, "Couldn’t import."));
    } finally {
      setBusy(false);
    }
  };

  const headers = prep?.headers ?? [];
  const colName = (i: number) => headers[i] || `Column ${i + 1}`;
  const consentReady = statement.trim() !== "" && (list.kind !== "new" || list.name.trim() !== "") && (list.kind !== "existing" || !!list.id);
  const topicNames = activeTopics.filter((t) => topics.includes(t.key)).map((t) => t.name);

  const primary = (() => {
    if (!review) return "Import";
    const n = review.newCount;
    if (n === 0) return review.existingCount > 0 && list.kind !== "none" ? `Add ${fmtCount(review.existingCount)} to the list` : "Nothing new to import";
    return confirm ? `Import ${fmtCount(n)} and send confirmations` : `Import ${fmtCount(n)}`;
  })();
  const canCommit = !!review && (review.newCount > 0 || (review.existingCount > 0 && list.kind !== "none"));

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            Import contacts · step {step + 1} of {STEPS.length}
          </DialogTitle>
          <DialogDescription className="sr-only">Add people outside Ogen from a CSV file, with their consent.</DialogDescription>
          <ol className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            {STEPS.map((s, i) => (
              <li
                key={s}
                className={cn(
                  "flex items-center gap-1.5",
                  i === step ? "font-semibold text-foreground" : i < step ? "text-secondary-foreground" : "text-tertiary-foreground",
                )}
              >
                <span
                  className={cn(
                    "inline-flex size-5 items-center justify-center rounded-full text-[11px]",
                    i < step ? "bg-foreground text-primary" : i === step ? "border border-foreground" : "border border-border",
                  )}
                >
                  {i < step ? <CheckIcon className="size-3" weight="bold" /> : i + 1}
                </span>
                {s}
              </li>
            ))}
          </ol>
        </DialogHeader>

        <div className="min-h-56 space-y-4">
          {step === 0 && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const f = e.dataTransfer.files[0];
                if (f) void pick(f);
              }}
              className={cn(
                "flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed p-10 text-center transition-colors",
                dragging ? "border-foreground bg-secondary" : "border-quaternary",
              )}
            >
              <FileCsvIcon className="size-8 text-tertiary-foreground" />
              <p className="text-sm text-secondary-foreground">
                Drop a CSV here, or{" "}
                <button type="button" className="cursor-pointer underline" onClick={() => inputRef.current?.click()}>
                  choose a file
                </button>
                .
              </p>
              <p className="text-xs text-tertiary-foreground">
                One person per row, with a header row. Up to 10 MB. An import is the only way to add someone without an Ogen
                account.
              </p>
              <input
                ref={inputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void pick(f);
                  e.target.value = "";
                }}
              />
              {busy && <p className="text-xs text-tertiary-foreground">Reading…</p>}
            </div>
          )}

          {step === 1 && prep && file && (
            <>
              <p className="text-sm text-secondary-foreground">
                {plural(prep.rowCount, "row")} in <b className="font-medium text-foreground">{file.name}</b>. Which columns hold the
                address and the name?
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="import-email">Email address</Label>
                  <select
                    id="import-email"
                    value={mapping.emailColumn}
                    onChange={(e) => setMapping((m) => ({ ...m, emailColumn: Number(e.target.value) }))}
                    className={selectClass}
                  >
                    <option value={-1}>Pick a column</option>
                    {headers.map((_, i) => (
                      <option key={i} value={i}>
                        {colName(i)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="import-name">Name</Label>
                  <select
                    id="import-name"
                    value={mapping.nameColumn}
                    onChange={(e) => setMapping((m) => ({ ...m, nameColumn: Number(e.target.value) }))}
                    className={selectClass}
                  >
                    <option value={-1}>No name column</option>
                    {headers.map((_, i) => (
                      <option key={i} value={i}>
                        {colName(i)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {prep.sample.length > 0 && mapping.emailColumn >= 0 && (
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="w-full text-left text-sm">
                    <thead className="text-xs text-tertiary-foreground">
                      <tr className="border-b border-border">
                        <th className="px-3 py-2 font-medium">Email address</th>
                        <th className="px-3 py-2 font-medium">Name</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {prep.sample.map((row, i) => (
                        <tr key={i}>
                          <td className="truncate px-3 py-1.5">{row[mapping.emailColumn] ?? ""}</td>
                          <td className="truncate px-3 py-1.5 text-secondary-foreground">
                            {mapping.nameColumn >= 0 ? (row[mapping.nameColumn] ?? "") : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="border-t border-border px-3 py-1.5 text-xs text-tertiary-foreground">
                    The first {prep.sample.length} of {plural(prep.rowCount, "row")}.
                  </p>
                </div>
              )}
            </>
          )}

          {step === 2 && file && prep && (
            <>
              <p className="text-sm text-secondary-foreground">
                {plural(prep.rowCount, "row")} from <b className="font-medium text-foreground">{file.name}</b>. Say how these people
                agreed to hear from Ogen. It’s stored on each contact and shown in its drawer.
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="import-method">How they agreed</Label>
                <select id="import-method" value={method} onChange={(e) => setMethod(e.target.value)} className={selectClass}>
                  {Object.entries(CONSENT_METHOD_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="import-statement">Consent statement</Label>
                <Textarea
                  id="import-statement"
                  rows={2}
                  value={statement}
                  onChange={(e) => setStatement(e.target.value)}
                  placeholder="Signed up for product news at the Ogen stand, Web Summit Lisbon, 11–14 Nov 2026."
                />
              </div>
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">Subscribe them to</legend>
                <div className="flex flex-wrap gap-x-5 gap-y-2 pt-1">
                  {activeTopics.map((t) => (
                    <label key={t.key} className="flex cursor-pointer items-center gap-2 text-sm">
                      <Checkbox
                        checked={topics.includes(t.key)}
                        onCheckedChange={(on) => setTopics((ts) => (on ? [...ts, t.key] : ts.filter((k) => k !== t.key)))}
                      />
                      {t.name}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="space-y-1.5">
                <Label htmlFor="import-list">Add them to</Label>
                <div className="flex flex-wrap gap-2">
                  <select
                    id="import-list"
                    value={list.kind === "existing" ? list.id : list.kind}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === "none") setList({ kind: "none" });
                      else if (v === "new") setList({ kind: "new", name: baseName(file) });
                      else setList({ kind: "existing", id: v });
                    }}
                    className={cn(selectClass, "sm:w-64")}
                  >
                    <option value="new">A new list</option>
                    <option value="none">No list</option>
                    {staticLists.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                  {list.kind === "new" && (
                    <Input
                      aria-label="New list name"
                      value={list.name}
                      onChange={(e) => setList({ kind: "new", name: e.target.value })}
                      className="flex-1"
                      placeholder="Web Summit 2026 leads"
                    />
                  )}
                </div>
              </div>
              <div className="flex items-start gap-3 rounded-md bg-secondary px-4 py-3">
                <div className="flex-1">
                  <div className="text-sm text-foreground">Ask them to confirm first</div>
                  <p className="text-xs text-tertiary-foreground">
                    {confirm
                      ? "Each new contact gets one confirmation email and stays Pending until they click it."
                      : "Only turn this off when they already confirmed somewhere else: they’ll get marketing email right away."}
                  </p>
                </div>
                <Switch checked={confirm} onChange={setConfirm} label="Ask them to confirm first" />
              </div>
            </>
          )}

          {step === 3 && review && prep && (
            <>
              <p className="text-sm text-secondary-foreground">{plural(prep.rowCount, "row")} checked.</p>
              <ul className="divide-y divide-border rounded-md border border-border text-sm">
                <ReviewRow
                  label="New contacts"
                  hint={
                    (confirm ? "Get a confirmation email" : "Confirmed now") +
                    (topicNames.length ? `, then ${topicNames.join(", ")}` : ", with no topic on")
                  }
                  n={review.newCount}
                  tag={confirm ? "Pending" : "Added"}
                />
                <ReviewRow
                  label="Already contacts"
                  hint={list.kind === "none" ? "Left as they are" : "Added to the list; their topics stay as they are"}
                  n={review.existingCount}
                  tag="Merged"
                />
                <ReviewRow label="Suppressed" hint="Bounced, complained or unsubscribed before; skipped" n={review.suppressedCount} tag="Skipped" />
                <ReviewRow label="Not valid" hint="No valid address, or a repeat; skipped" n={review.invalidCount} tag="Error" bad />
              </ul>
              {review.problems.length > 0 && (
                <button
                  type="button"
                  className="cursor-pointer text-sm underline"
                  onClick={() =>
                    downloadCSV(`${baseName(file!)}-not-imported.csv`, [
                      ["row", "value", "problem"],
                      ...review.problems.map((p) => [String(p.row), p.value, PROBLEM_LABEL[p.reason] ?? p.reason]),
                    ])
                  }
                >
                  Download the {review.problems.length < review.invalidCount ? `first ${review.problems.length} of the ` : ""}
                  {plural(review.invalidCount, "row")} that {review.invalidCount === 1 ? "isn’t" : "aren’t"} valid
                </button>
              )}
            </>
          )}

          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>

        <DialogFooter>
          {step > 0 && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setStep((s) => s - 1)} className="mr-auto">
              Back
            </Button>
          )}
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => close(false)}>
            Cancel
          </Button>
          {step === 0 && (
            <Button variant="defaultInverted" size="sm" disabled={busy} onClick={() => inputRef.current?.click()}>
              <UploadSimpleIcon className="size-3.5" />
              Choose a file
            </Button>
          )}
          {step === 1 && (
            <Button variant="defaultInverted" size="sm" disabled={mapping.emailColumn < 0} onClick={() => setStep(2)}>
              Continue
            </Button>
          )}
          {step === 2 && (
            <Button variant="defaultInverted" size="sm" disabled={busy || !consentReady} onClick={() => void toReview()}>
              {busy ? "Checking…" : "Continue to review"}
            </Button>
          )}
          {step === 3 && (
            <Button variant="defaultInverted" size="sm" disabled={busy || !canCommit} onClick={() => void commit()}>
              {busy ? "Importing…" : primary}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReviewRow({ label, hint, n, tag, bad }: { label: string; hint: string; n: number; tag: string; bad?: boolean }) {
  return (
    <li className="flex items-center gap-4 px-4 py-3">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-foreground">{label}</span>
        <span className="text-xs text-tertiary-foreground">{hint}</span>
      </span>
      <span className="font-display text-xl tabular-nums">{fmtCount(n)}</span>
      <span
        className={cn(
          "w-16 rounded-full px-2 py-0.5 text-center text-[11px] font-semibold",
          bad && n > 0 ? "bg-red-500/12 text-red-800" : "bg-secondary text-secondary-foreground",
        )}
      >
        {tag}
      </span>
    </li>
  );
}
