"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowSquareOutIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { errorMessage, setTags } from "../api";
import { Card, CardTitle, Chip, StatusPill } from "../bits";
import { MAX_TAGS, byText } from "../labels";
import { TagPopover } from "../Menus";
import { useLinks } from "../useLookups";
import type { FeedbackDetail, FeedbackSummary } from "../types";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-tertiary-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </div>
  );
}

function ItemLink({ item }: { item: FeedbackSummary }) {
  return (
    <Link href={`/feedback/${encodeURIComponent(item.displayId)}`} className="flex min-w-0 items-center gap-2 py-1 hover:underline">
      <span className="shrink-0 font-mono text-xs text-tertiary-foreground">{item.displayId}</span>
      <span className="min-w-0 flex-1 truncate text-sm">{item.title}</span>
      <StatusPill status={item.status} />
    </Link>
  );
}

// FromCard is who sent it and from where, how much else they've sent, and
// the items merged into this one.
export function FromCard({ detail }: { detail: FeedbackDetail }) {
  const { tester, workspace, feedbackCount, openCount } = detail.reporter;
  const t = tester.userId ? tester : detail.feedback.summary.tester;
  const w = workspace.tenantId ? workspace : detail.feedback.summary.workspace;
  return (
    <Card>
      <CardTitle>From</CardTitle>
      <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-2 px-5 py-4 text-sm">
        <Field label="User">
          <span className={t.removed ? "text-tertiary-foreground line-through" : ""}>{t.name || "—"}</span>
          {t.removed && <span className="ml-1 text-xs text-tertiary-foreground">removed from the workspace</span>}
        </Field>
        <Field label="Email">{t.email || "—"}</Field>
        {t.role && <Field label="Role">{t.role === "owner" ? "Owner" : "Member"}</Field>}
        <Field label="Workspace">
          {w.tenantId ? (
            <Link href={`/tenants/${encodeURIComponent(w.tenantId)}`} className="hover:underline">
              {w.name || w.slug}
            </Link>
          ) : (
            "—"
          )}
        </Field>
        {w.tierName && <Field label="Tier">{w.tierName}</Field>}
        {w.groups.length > 0 && (
          <Field label="Groups">
            <span className="flex flex-wrap gap-1">
              {w.groups.map((g) => (
                <Chip key={g.id}>{g.name}</Chip>
              ))}
            </span>
          </Field>
        )}
        {feedbackCount > 0 && (
          <Field label="Their feedback">
            {feedbackCount.toLocaleString()} sent · {openCount.toLocaleString()} open
          </Field>
        )}
      </dl>
      {detail.duplicates.length > 0 && (
        <div className="border-t border-border px-5 py-3">
          <p className="mb-1 text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">
            Duplicates merged here ({detail.duplicates.length})
          </p>
          {detail.duplicates.map((d) => (
            <ItemLink key={d.id} item={d} />
          ))}
        </div>
      )}
    </Card>
  );
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

// browserOf names the browser and OS in a user agent, roughly.
function browserOf(ua: string): string {
  if (!ua) return "";
  const browser =
    /Edg\/(\d+)/.exec(ua)?.[0].replace("Edg/", "Edge ") ??
    /Firefox\/(\d+)/.exec(ua)?.[0].replace("/", " ") ??
    /Chrome\/(\d+)/.exec(ua)?.[0].replace("/", " ") ??
    (ua.includes("Safari") && /Version\/(\d+)/.exec(ua) ? `Safari ${/Version\/(\d+)/.exec(ua)?.[1]}` : "");
  const os = /Mac OS X/.test(ua)
    ? "macOS"
    : /Windows/.test(ua)
      ? "Windows"
      : /Android/.test(ua)
        ? "Android"
        : /iPhone|iPad/.test(ua)
          ? "iOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return [browser, os].filter(Boolean).join(" on ") || ua;
}

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
      {children}
      <ArrowSquareOutIcon className="size-3 shrink-0" />
    </a>
  );
}

// ContextCard is what the app captured when the tester sent it: where they
// were, versions, browser, console errors, what they did just before, and
// the error-monitor trace and replay.
export function ContextCard({ detail }: { detail: FeedbackDetail }) {
  const links = useLinks();
  const c = detail.feedback.context ?? {};
  const errors = Array.isArray(c.console_errors) ? c.console_errors.map(String) : [];
  const recent = Array.isArray(c.recent_actions) ? (c.recent_actions as Record<string, unknown>[]) : [];
  const campaign = str(c.campaign_id);
  const post = str(c.post_id);
  const trace = str(c.sentry_trace_id);
  const replay = str(c.sentry_replay_id);
  const versions = [str(c.ui_version) && `UI ${str(c.ui_version)}`, str(c.api_version) && `API ${str(c.api_version)}`]
    .filter(Boolean)
    .join(" · ");

  return (
    <Card>
      <CardTitle>Context</CardTitle>
      <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-2 px-5 py-4 text-sm">
        {str(c.screen) && <Field label="Screen">{str(c.screen)}</Field>}
        {str(c.route) && (
          <Field label="URL">
            <code className="font-mono text-xs">{str(c.route)}</code>
          </Field>
        )}
        {post && (
          <Field label="Post">
            {links.ogenAppUrl && campaign ? (
              <ExternalLink href={`${links.ogenAppUrl}/campaigns/${encodeURIComponent(campaign)}/posts/${encodeURIComponent(post)}`}>
                Open in Ogen
              </ExternalLink>
            ) : (
              <code className="font-mono text-xs">{post}</code>
            )}
          </Field>
        )}
        {!post && campaign && (
          <Field label="Campaign">
            {links.ogenAppUrl ? (
              <ExternalLink href={`${links.ogenAppUrl}/campaigns/${encodeURIComponent(campaign)}`}>Open in Ogen</ExternalLink>
            ) : (
              <code className="font-mono text-xs">{campaign}</code>
            )}
          </Field>
        )}
        {versions && <Field label="Versions">{versions}</Field>}
        {str(c.user_agent) && <Field label="Browser">{browserOf(str(c.user_agent))}</Field>}
        {str(c.viewport) && <Field label="Viewport">{str(c.viewport)}</Field>}
        {(str(c.locale) || str(c.tz)) && <Field label="Locale">{[str(c.locale), str(c.tz)].filter(Boolean).join(" · ")}</Field>}
        {errors.length > 0 && (
          <Field label="Errors">
            <ul className="space-y-1">
              {errors.map((e, i) => (
                <li key={i} className="font-mono text-xs break-all text-destructive">
                  {e}
                </li>
              ))}
            </ul>
          </Field>
        )}
        {recent.length > 0 && (
          <Field label="Just before">
            <ul className="space-y-0.5 text-xs">
              {recent.map((a, i) => (
                <li key={i} className="text-secondary-foreground">
                  {[str(a.category), str(a.type)].filter(Boolean).join(" · ")}
                  {str(a.at) && <span className="text-tertiary-foreground"> · {new Date(str(a.at)).toLocaleTimeString()}</span>}
                </li>
              ))}
            </ul>
          </Field>
        )}
        {trace && (
          <Field label="Trace">
            {links.sentryOrgUrl ? (
              <ExternalLink href={`${links.sentryOrgUrl}/explore/traces/trace/${encodeURIComponent(trace)}/`}>Sentry trace</ExternalLink>
            ) : (
              <code className="font-mono text-xs break-all">{trace}</code>
            )}
          </Field>
        )}
        {replay && (
          <Field label="Replay">
            {links.sentryOrgUrl ? (
              <ExternalLink href={`${links.sentryOrgUrl}/replays/${encodeURIComponent(replay)}/`}>Session replay</ExternalLink>
            ) : (
              <code className="font-mono text-xs break-all">{replay}</code>
            )}
          </Field>
        )}
      </dl>
    </Card>
  );
}

// TagsCard edits the item's tags in place, optimistically.
export function TagsCard({
  item,
  open,
  onOpenChange,
  onChanged,
}: {
  item: FeedbackSummary;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onChanged: (tags: string[]) => void;
}) {
  const toast = useToast();
  const [tags, setLocal] = useState(item.tags);
  const [synced, setSynced] = useState(item.tags);
  // Follow the server's tags when the item is refetched.
  if (synced !== item.tags) {
    setSynced(item.tags);
    setLocal(item.tags);
  }

  const write = async (next: string[]) => {
    const before = tags;
    setLocal(next);
    try {
      const saved = await setTags(item.id, next);
      onChanged(saved.tags);
    } catch (e) {
      setLocal(before);
      toast(errorMessage(e, "Couldn’t save the tags."), { tone: "error" });
    }
  };

  return (
    <Card>
      <CardTitle
        right={
          tags.length < MAX_TAGS && (
            <TagPopover
              open={open}
              onOpenChange={onOpenChange}
              onAdd={(t) => !tags.includes(t) && void write([...tags, t].sort(byText))}
              trigger={
                <Button variant="ghost" size="sm">
                  <PlusIcon className="size-3.5" />
                  Add
                </Button>
              }
            />
          )
        }
      >
        Tags
      </CardTitle>
      <div className="flex flex-wrap gap-1.5 px-5 py-4">
        {tags.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-[3px] border border-border bg-secondary py-0.5 pr-1 pl-1.5 text-xs">
            {t}
            <button
              type="button"
              aria-label={`Remove ${t}`}
              onClick={() => void write(tags.filter((x) => x !== t))}
              className="cursor-pointer text-tertiary-foreground hover:text-foreground"
            >
              <XIcon className="size-3" />
            </button>
          </span>
        ))}
        {tags.length === 0 && <span className="text-sm text-tertiary-foreground">No tags yet. Press T to add one.</span>}
        {tags.length >= MAX_TAGS && <span className="w-full text-xs text-tertiary-foreground">That’s the maximum of {MAX_TAGS}.</span>}
      </div>
    </Card>
  );
}
