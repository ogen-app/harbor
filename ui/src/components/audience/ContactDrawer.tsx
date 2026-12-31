"use client";

import { useEffect, useState } from "react";
import { CaretDownIcon, CaretRightIcon, XIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerBody, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { Chip } from "@/components/feedback/bits";
import { MenuButton } from "@/components/feedback/Menus";
import {
  addToList,
  errorMessage,
  getContact,
  removeFromList,
  setWeeklyReport,
  unsubscribeFromAll,
  updateContactTopics,
} from "./api";
import { AddToListMenu, AudienceType, Initials, StatusPill, isStaticList } from "./bits";
import {
  CONSENT_METHOD_LABEL,
  ROLE_LABEL,
  SUPPRESSION_REASON_LABEL,
  WORKSPACE_STATUS_LABEL,
  fmtDate,
  fmtShortDate,
  humanize,
} from "./labels";
import type { Audience, Contact, ContactDetail, ContactTopic, Topic } from "./types";
import type { AudienceData } from "./useCatalog";

// How a topic change came about, as the consent paragraph says it.
function changeVia(t: ContactTopic): string {
  switch (t.source) {
    case "user":
      return "from their email preferences";
    case "link":
      return "from a link in an email";
    case "operator":
      return t.changedBy ? `by ${t.changedBy}` : "by an operator";
    case "import":
      return t.changedBy ? `at import by ${t.changedBy}` : "at import";
    default:
      return "";
  }
}

// consentText is the drawer's Consent paragraph: how the contact came to be
// emailed, then each topic choice made since, oldest first.
function consentText(c: Contact, topics: Map<string, Topic>): string[] {
  const out: string[] = [];
  if (c.source === "account") {
    out.push(
      `Ogen account since ${fmtDate(c.createdAt)}. Signed up and accepted the terms, so they get the topics that are on by default.`,
    );
  } else {
    const how = c.consent ? CONSENT_METHOD_LABEL[c.consent.method] ?? humanize(c.consent.method) : "";
    const by = c.consent?.by ? ` by ${c.consent.by}` : "";
    out.push(
      `${c.source === "import" ? "Imported" : "Added"} on ${fmtDate(c.consent?.at ?? c.createdAt)}${by}.` +
        (how ? ` ${how}${c.consent?.statement ? `: “${c.consent.statement}”` : ""}${/[.!?]$/.test(c.consent?.statement ?? "") ? "" : "."}` : ""),
    );
    out.push(c.confirmedAt ? `Confirmed on ${fmtDate(c.confirmedAt)}.` : "Hasn’t confirmed yet, so gets no marketing email.");
  }
  const changes = c.topics
    .filter((t) => t.source !== "default" && t.changedAt)
    .sort((a, b) => (a.changedAt! < b.changedAt! ? -1 : 1));
  for (const t of changes) {
    const name = topics.get(t.key)?.name ?? t.key;
    const verb = t.subscribed ? "Turned on" : "Turned off";
    const via = changeVia(t);
    out.push(`${verb} ${name} on ${fmtDate(t.changedAt)}${via ? ` ${via}` : ""}.`);
  }
  return out;
}

function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-2 border-b border-border py-4 last:border-b-0">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

// ContactDrawer opens a contact: consent, topic switches, the weekly report
// per owned workspace, workspaces, lists and recent marketing email. Every
// change is recorded on the contact with the operator's email.
export function ContactDrawer({
  id,
  data,
  onClose,
  onChanged,
}: {
  id: string | null;
  data: AudienceData;
  onClose: () => void;
  onChanged: (c: Contact) => void;
}) {
  const toast = useToast();
  const [detail, setDetail] = useState<ContactDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [weeklyOpen, setWeeklyOpen] = useState(false);
  const [confirmUnsub, setConfirmUnsub] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setError(null);
    getContact(id, controller.signal)
      .then(setDetail)
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(e, "Couldn’t load the contact."));
      });
    return () => controller.abort();
  }, [id, version]);

  // A new contact starts closed up.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDetail(null);
    setWeeklyOpen(false);
    setConfirmUnsub(false);
  }, [id]);

  const topics = new Map(data.catalog.topics.map((t) => [t.key, t]));
  const c = detail?.contact;

  // apply runs a write that answers the updated contact.
  const apply = async (key: string, write: () => Promise<Contact>, done?: string) => {
    setBusy(key);
    try {
      const updated = await write();
      // The drawer may have moved on to another contact while this was in
      // flight; only the contact it was made for takes the answer.
      setDetail((d) => (d && d.contact.id === updated.id ? { ...d, contact: updated } : d));
      onChanged(updated);
      if (done) toast(done);
    } catch (e) {
      toast(errorMessage(e, "Couldn’t save the change."), { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const listWrite = async (list: Audience, add: boolean) => {
    if (!c) return;
    setBusy(`list:${list.id}`);
    try {
      if (add) await addToList(list.id, [c.id]);
      else await removeFromList(list.id, [c.id]);
      toast(add ? `Added to ${list.name}.` : `Removed from ${list.name}.`);
      setVersion((v) => v + 1);
      data.reload();
    } catch (e) {
      toast(errorMessage(e, "Couldn’t change the list."), { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const owned = c?.workspaces.filter((w) => w.role === "owner") ?? [];
  const reportsOn = owned.filter((w) => w.weeklyReport).length;
  const blocked = detail?.suppressions.find((s) => s.scope === "all");

  return (
    <Drawer open={!!id} onOpenChange={(v) => !v && onClose()}>
      <DrawerContent className="max-w-[min(34rem,calc(100vw-2.5rem))]">
        <DrawerHeader>
          {c ? (
            <div className="flex items-center gap-3">
              <Initials name={c.name} email={c.email} />
              <div className="min-w-0 flex-1">
                <DrawerTitle className="truncate">{c.name || c.email}</DrawerTitle>
                <DrawerDescription className="truncate">{c.email}</DrawerDescription>
              </div>
              <StatusPill status={c.status} />
            </div>
          ) : (
            <>
              <DrawerTitle>{error ? "Contact" : "Loading…"}</DrawerTitle>
              <DrawerDescription className="sr-only">A marketing contact</DrawerDescription>
            </>
          )}
        </DrawerHeader>

        <DrawerBody className="py-0">
          {error && <p className="py-4 text-sm text-destructive">{error}</p>}
          {!c && !error && (
            <div className="space-y-3 py-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-4 animate-pulse rounded bg-secondary" />
              ))}
            </div>
          )}
          {c && detail && (
            <>
              <Section title="Consent">
                <div className="space-y-1.5 text-sm text-secondary-foreground">
                  {consentText(c, topics).map((line, i) => (
                    <p key={i}>{line}</p>
                  ))}
                  {blocked && (
                    <p className="text-red-800">
                      {SUPPRESSION_REASON_LABEL[blocked.reason] ?? humanize(blocked.reason)} on {fmtDate(blocked.createdAt)}: gets
                      no email at all, transactional included. Remove it on the Suppressions tab.
                    </p>
                  )}
                </div>
              </Section>

              <Section title="Topics">
                <div className="space-y-3">
                  {c.topics.map((t) => {
                    const topic = topics.get(t.key);
                    return (
                      <div key={t.key} className="flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm text-foreground">{topic?.name ?? t.key}</div>
                          {topic?.description && <div className="text-xs text-tertiary-foreground">{topic.description}</div>}
                        </div>
                        <Switch
                          checked={t.subscribed}
                          disabled={busy !== null}
                          onChange={(on) =>
                            void apply(`topic:${t.key}`, () => updateContactTopics(c.id, { [t.key]: on }))
                          }
                          label={`${topic?.name ?? t.key} for ${c.email}`}
                        />
                      </div>
                    );
                  })}
                  {owned.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setWeeklyOpen((v) => !v)}
                        aria-expanded={weeklyOpen}
                        className="flex w-full cursor-pointer items-center gap-3 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-sm text-foreground">Weekly report</div>
                          <div className="text-xs text-tertiary-foreground">
                            Per workspace · on for {reportsOn} of {owned.length} owned
                          </div>
                        </div>
                        {weeklyOpen ? (
                          <CaretDownIcon className="size-4 text-tertiary-foreground" />
                        ) : (
                          <CaretRightIcon className="size-4 text-tertiary-foreground" />
                        )}
                      </button>
                      {weeklyOpen && (
                        <div className="mt-2 space-y-2 border-l border-border pl-3">
                          {owned.map((w) => (
                            <div key={w.tenantId} className="flex items-center gap-3">
                              <span className="min-w-0 flex-1 truncate text-sm text-secondary-foreground">{w.tenantName}</span>
                              <Switch
                                checked={w.weeklyReport}
                                disabled={busy !== null}
                                onChange={(on) =>
                                  void apply(`weekly:${w.tenantId}`, () => setWeeklyReport(c.id, w.tenantId, on))
                                }
                                label={`Weekly report for ${w.tenantName}`}
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </Section>

              {c.workspaces.length > 0 && (
                <Section title="Workspaces">
                  <ul className="space-y-1 text-sm">
                    {c.workspaces.map((w) => (
                      <li key={w.tenantId} className="flex flex-wrap items-center gap-x-1.5 text-secondary-foreground">
                        <span className="text-foreground">{w.tenantName}</span>
                        <span className="text-tertiary-foreground">· {ROLE_LABEL[w.role]?.toLowerCase() ?? w.role}</span>
                        {w.tierName && <span className="text-tertiary-foreground">· {w.tierName}</span>}
                        {w.workspaceStatus && w.workspaceStatus !== "active" && (
                          <Chip>{WORKSPACE_STATUS_LABEL[w.workspaceStatus] ?? w.workspaceStatus}</Chip>
                        )}
                      </li>
                    ))}
                  </ul>
                </Section>
              )}

              <Section title="Lists">
                {detail.lists.length === 0 ? (
                  <p className="text-sm text-tertiary-foreground">Not in any list.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {detail.lists.map((l) => (
                      <li key={l.id} className="flex items-center gap-2 text-sm">
                        <span className="min-w-0 flex-1 truncate text-foreground">{l.name}</span>
                        <span className="text-xs">
                          <AudienceType audience={l} />
                        </span>
                        {isStaticList(l) && (
                          <button
                            type="button"
                            aria-label={`Remove from ${l.name}`}
                            disabled={busy !== null}
                            onClick={() => void listWrite(l, false)}
                            className="inline-flex cursor-pointer rounded-full p-1 text-tertiary-foreground hover:bg-secondary hover:text-foreground disabled:opacity-50"
                          >
                            <XIcon className="size-3" weight="bold" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              <Section title="Recent marketing email">
                {detail.recentEmails.length === 0 ? (
                  <p className="text-sm text-tertiary-foreground">No marketing email yet.</p>
                ) : (
                  <ul className="space-y-1.5 text-sm">
                    {detail.recentEmails.map((e) => (
                      <li key={e.id} className="flex items-center gap-3">
                        <span className="w-14 shrink-0 text-xs text-tertiary-foreground tabular-nums">{fmtShortDate(e.createdAt)}</span>
                        <span className="min-w-0 flex-1 truncate text-foreground">{humanize(e.templateId)}</span>
                        <span className="text-xs text-secondary-foreground">{humanize(e.status)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </>
          )}
        </DrawerBody>

        {c && (
          <DrawerFooter className="justify-between">
            {confirmUnsub ? (
              <div className="flex flex-1 flex-wrap items-center gap-2">
                <span className="mr-auto text-sm text-secondary-foreground">
                  Stop all marketing email to {c.email}? Transactional email still goes out.
                </span>
                <Button variant="ghost" size="sm" onClick={() => setConfirmUnsub(false)}>
                  Cancel
                </Button>
                <Button
                  variant="destructiveInverted"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() =>
                    void apply("unsub", () => unsubscribeFromAll(c.id), "Unsubscribed from all marketing email.").then(() =>
                      setConfirmUnsub(false),
                    )
                  }
                >
                  Unsubscribe
                </Button>
              </div>
            ) : (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy !== null || c.status === "unsubscribed" || c.status === "blocked"}
                  onClick={() => setConfirmUnsub(true)}
                >
                  Unsubscribe from all
                </Button>
                <AddToListMenu
                  lists={data.catalog.lists}
                  align="end"
                  onPick={(l) => void listWrite(l, true)}
                  onCreated={(l) => void listWrite(l, true)}
                  trigger={<MenuButton disabled={busy !== null}>Add to list</MenuButton>}
                />
              </>
            )}
          </DrawerFooter>
        )}
      </DrawerContent>
    </Drawer>
  );
}
