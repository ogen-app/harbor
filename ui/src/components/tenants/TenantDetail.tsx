"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowLeftIcon,
  InstagramLogoIcon,
  FacebookLogoIcon,
  XLogoIcon,
  TwitterLogoIcon,
  LinkedinLogoIcon,
  TiktokLogoIcon,
  YoutubeLogoIcon,
  PinterestLogoIcon,
  ThreadsLogoIcon,
  SnapchatLogoIcon,
  RedditLogoIcon,
  WhatsappLogoIcon,
  TelegramLogoIcon,
  DiscordLogoIcon,
  MastodonLogoIcon,
  TwitchLogoIcon,
  type Icon,
} from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { InfoIcon } from "@/components/dashboard/primitives";
import { DailyTokenCostChart } from "@/components/dashboard/DailyTokenCostChart";
import { Loader } from "@/components/ui/loader";
import { Button } from "@/components/ui/button";
import {
  type Tenant,
  type ClassificationLabel,
  type ActivityEvent,
  type ActivityDay,
  type ActivityState,
  type TenantUser,
  type UsersState,
  type ZernioAccount,
  type ZernioState,
  formatDate,
  formatBytes,
  StatusLabel,
  LabelChip,
  DetailRow,
} from "@/components/tenants/shared";
import { ActivityCard } from "@/components/tenants/ActivityCard";
import { EmailsCard } from "@/components/tenants/EmailsCard";
import { AccessCard } from "@/components/tenants/AccessCard";
import { TenantBillingCard } from "@/components/billing/TenantBillingCard";
import { TenantPnlTab } from "./TenantPnlTab";
import { TenantFeedbackTab } from "@/components/feedback/TenantFeedbackTab";
import { TenantLifecycleCard } from "./lifecycle/TenantLifecycleCard";
import { BillingStatusBadge } from "@/components/billing/format";

interface DetailResponse {
  available: boolean;
  found?: boolean;
  tenant?: Tenant;
  error?: string;
}

// tenantIdFromLocation reads the trailing path segment (/tenants/<id>) from the
// browser URL. The detail route ships as a single static shell that the Go
// server serves for every /tenants/<id> request, so the real id lives in the URL
// rather than in the build-time route param. Read on the client only (in an
// effect) to avoid a hydration mismatch against the prerendered shell.
function tenantIdFromLocation(): string | null {
  const parts = window.location.pathname.split("/").filter(Boolean);
  const last = parts[parts.length - 1];
  return last ? decodeURIComponent(last) : null;
}

// ── page chrome ───────────────────────────────────────────────────────────────

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex-1 overflow-auto flex flex-col">
      <header className="h-20 border-b border-border flex items-center gap-4 px-6 shrink-0">
        <Button
          asChild
          variant="ghost"
          size="smIcon"
          aria-label="Back to tenants"
        >
          <Link href="/tenants">
            <ArrowLeftIcon className="size-4" />
          </Link>
        </Button>
        {children}
      </header>
    </main>
  );
}

// ── metrics card ──────────────────────────────────────────────────────────────

// CellLabel is the shared uppercase label + info tooltip atop each metric cell.
function CellLabel({ label, info }: { label: string; info?: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-xs font-semibold uppercase tracking-wide text-tertiary-foreground">
        {label}
      </span>
      {info && <InfoIcon text={info} />}
    </div>
  );
}

// MetricCell is one cell of the metric strip (dividers/background are owned by
// the parent ProfileCard).
function MetricCell({
  label,
  value,
  info,
}: {
  label: string;
  value: React.ReactNode;
  info?: string;
}) {
  return (
    <div className="p-5">
      <CellLabel label={label} info={info} />
      <p className="mt-2 font-display text-2xl font-semibold text-foreground font-mono">
        {value}
      </p>
    </div>
  );
}

// GroupChips renders the header's "Groups:" list. It caps the number of chips
// shown with a "+N" indicator (and a title listing all) so a tenant with many
// groups never clips silently in the fixed-height header.
function GroupChips({ groups }: { groups: ClassificationLabel[] }) {
  const MAX = 6;
  const shown = groups.slice(0, MAX);
  const extra = groups.length - shown.length;
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span className="shrink-0 text-xs text-tertiary-foreground">Groups:</span>
      <div className="flex min-w-0 items-center gap-1">
        {shown.map((g) => (
          <LabelChip key={g.id} label={g.name} color={g.color} />
        ))}
        {extra > 0 && (
          <span
            className="shrink-0 rounded-full bg-secondary px-1.5 py-0.5 text-[11px] font-medium leading-none text-tertiary-foreground"
            title={groups.map((g) => g.name).join(", ")}
          >
            +{extra}
          </span>
        )}
      </div>
    </div>
  );
}

// ProfileCard merges the tenant's core metrics (users, Zernio, R2) and its
// identity details into a single card: a metric strip above, identity below.
function ProfileCard({ tenant }: { tenant: Tenant }) {
  return (
    <div className="rounded-lg bg-primary">
      <div className="grid grid-cols-1 divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <MetricCell
          label="Users"
          value={tenant.users}
          info="People with a user account in this tenant, from the Ogen control-plane database."
        />
        <MetricCell
          label="Zernio profiles"
          value={tenant.zernioProfiles}
          info="Active social profiles this tenant has connected through Zernio."
        />
        <MetricCell
          label="R2 storage"
          value={formatBytes(tenant.r2Bytes)}
          info="Total size of this tenant's files stored in Cloudflare R2 object storage."
        />
      </div>
      <div className="border-t border-border p-6">
        <h2 className="mb-4 text-xs font-semibold uppercase tracking-wide text-tertiary-foreground">
          Identity
        </h2>
        <div className="grid gap-x-10 gap-y-2.5 sm:grid-cols-2">
          <DetailRow
            label="Tenant ID"
            value={<span className="font-mono">{tenant.id}</span>}
          />
          <DetailRow
            label="Slug"
            value={<span className="font-mono">{tenant.slug}</span>}
          />
          <DetailRow label="Registered" value={formatDate(tenant.createdAt)} />
          <DetailRow label="Status" value={<StatusLabel status={tenant.status} />} />
        </div>
      </div>
    </div>
  );
}

// ── users list ────────────────────────────────────────────────────────────────

// initials derives up-to-two uppercase letters from a name, falling back to email.
function initials(name: string, email: string): string {
  const source = name.trim() || email;
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

function UserRow({ user }: { user: TenantUser }) {
  return (
    <li className="flex items-center gap-3 px-6 py-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-secondary-foreground">
        {initials(user.name, user.email)}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground">
          {user.name || "—"}
        </p>
        <p className="truncate text-xs text-tertiary-foreground">
          {user.email || "—"}
        </p>
      </div>
      <span className="shrink-0 text-xs tabular-nums text-tertiary-foreground">
        {formatDate(user.createdAt)}
      </span>
    </li>
  );
}

// UsersSection lists a tenant's members. total is the authoritative count (the
// list itself is capped server-side), so a truncation note can be shown.
function UsersSection({ state, total }: { state: UsersState; total: number }) {
  return (
    <section className="rounded-lg bg-primary">
      <div className="flex items-center justify-between gap-3 border-b border-border px-6 py-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-tertiary-foreground">
          Users
        </h2>
        <span className="text-xs tabular-nums text-tertiary-foreground">
          {total}
        </span>
      </div>
      {state.loading ? (
        <div className="flex items-center gap-2 px-6 py-5 text-xs text-tertiary-foreground">
          <Loader className="size-3.5 border-[1.5px]" />
          Loading users…
        </div>
      ) : state.error ? (
        <p className="px-6 py-5 text-xs text-tertiary-foreground">
          Users unavailable — {state.error}
        </p>
      ) : !state.users || state.users.length === 0 ? (
        <p className="px-6 py-5 text-xs text-tertiary-foreground">No users</p>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {state.users.map((u) => (
              <UserRow key={u.id} user={u} />
            ))}
          </ul>
          {state.users.length < total && (
            <p className="border-t border-border px-6 py-3 text-xs text-tertiary-foreground">
              Showing the {state.users.length} most recent of {total}.
            </p>
          )}
        </>
      )}
    </section>
  );
}

// ── zernio accounts ────────────────────────────────────────────────────────────

// Each known platform maps to its Phosphor brand logo, tinted in the platform's
// brand colour (no background). The text-[#…] literals are static so Tailwind
// picks them up; black-brand marks use text-foreground so they adapt to theme.
type PlatformStyle = { Icon: Icon; color: string };

const PLATFORMS: Record<string, PlatformStyle> = {
  instagram: { Icon: InstagramLogoIcon, color: "text-[#E4405F]" },
  facebook: { Icon: FacebookLogoIcon, color: "text-[#1877F2]" },
  twitter: { Icon: TwitterLogoIcon, color: "text-[#1DA1F2]" },
  x: { Icon: XLogoIcon, color: "text-foreground" },
  linkedin: { Icon: LinkedinLogoIcon, color: "text-[#0A66C2]" },
  tiktok: { Icon: TiktokLogoIcon, color: "text-foreground" },
  youtube: { Icon: YoutubeLogoIcon, color: "text-[#FF0000]" },
  pinterest: { Icon: PinterestLogoIcon, color: "text-[#E60023]" },
  threads: { Icon: ThreadsLogoIcon, color: "text-foreground" },
  snapchat: { Icon: SnapchatLogoIcon, color: "text-[#F5B301]" },
  reddit: { Icon: RedditLogoIcon, color: "text-[#FF4500]" },
  whatsapp: { Icon: WhatsappLogoIcon, color: "text-[#25D366]" },
  telegram: { Icon: TelegramLogoIcon, color: "text-[#229ED9]" },
  discord: { Icon: DiscordLogoIcon, color: "text-[#5865F2]" },
  mastodon: { Icon: MastodonLogoIcon, color: "text-[#6364FF]" },
  twitch: { Icon: TwitchLogoIcon, color: "text-[#9146FF]" },
};

// Common alternative spellings → canonical platform key.
const PLATFORM_ALIASES: Record<string, string> = {
  ig: "instagram",
  fb: "facebook",
  meta: "facebook",
  yt: "youtube",
  snap: "snapchat",
  xtwitter: "x",
  twitterx: "x",
};

function platformStyle(platform: string): PlatformStyle | null {
  const key = platform.toLowerCase().replace(/[^a-z0-9]/g, "");
  return PLATFORMS[PLATFORM_ALIASES[key] ?? key] ?? null;
}

// PlatformBadge shows a connected profile's social-network logo tinted in its
// brand colour, falling back to the platform's first two letters when the
// network isn't recognised.
function PlatformBadge({ platform }: { platform: string }) {
  const style = platformStyle(platform);
  if (!style) {
    return (
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-secondary text-xs font-semibold uppercase text-tertiary-foreground">
        {platform.slice(0, 2) || "–"}
      </span>
    );
  }
  const { Icon: PlatformIcon, color } = style;
  return (
    <span className="flex size-9 shrink-0 items-center justify-center">
      <PlatformIcon className={cn("size-7", color)} weight="fill" />
    </span>
  );
}

// AccountStat is one labelled throughput number in a Zernio account row.
function AccountStat({
  label,
  value,
  danger,
}: {
  label: string;
  value: number;
  danger?: boolean;
}) {
  return (
    <div className="text-right">
      <p
        className={cn(
          "text-base font-mono leading-none",
          danger && value > 0 ? "text-red-600" : "text-foreground",
        )}
      >
        {value}
      </p>
      <p className="mt-1 text-[10px] uppercase tracking-wide text-tertiary-foreground">
        {label}
      </p>
    </div>
  );
}

function ZernioRow({ account: a }: { account: ZernioAccount }) {
  return (
    <li className="flex flex-col gap-4 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-3">
        <PlatformBadge platform={a.platform} />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">
            {a.username ? `@${a.username}` : "—"}
          </p>
          <p className="truncate text-xs text-tertiary-foreground">
            <span className="capitalize">{a.platform || "unknown"}</span>
            {a.lastPostAt
              ? ` · last post ${formatDate(a.lastPostAt)}`
              : a.createdAt
                ? ` · joined ${formatDate(a.createdAt)}`
                : ""}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 sm:justify-end">
        <AccountStat label="Scheduled" value={a.scheduledPosts} />
        <AccountStat label="Published" value={a.publishedPosts} />
        <AccountStat label="Failed" value={a.failedPosts} danger />
        <AccountStat label="Total" value={a.totalPosts} />
        <span className="inline-flex items-center gap-1.5">
          <span
            className={cn(
              "size-2 rounded-full",
              a.isActive ? "bg-emerald-500" : "bg-amber-500",
            )}
          />
          <span className="text-xs text-secondary-foreground">
            {a.isActive ? "Active" : "Inactive"}
          </span>
        </span>
      </div>
    </li>
  );
}

// ZernioSection is the screen-wide connected-accounts block: one row per social
// profile with its post throughput.
function ZernioSection({ state, total }: { state: ZernioState; total: number }) {
  const count = state.accounts?.length ?? total;
  return (
    <section className="rounded-lg bg-primary">
      <div className="flex items-center justify-between gap-3 border-b border-border px-6 py-4">
        <div className="flex items-center gap-1.5">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-tertiary-foreground">
            Zernio accounts
          </h2>
          <InfoIcon text="Social profiles this tenant has connected through Zernio, each with its post throughput — scheduled, published, failed, and total — from the Ogen posts table." />
        </div>
        <span className="text-xs tabular-nums text-tertiary-foreground font-mono">
          {count}
        </span>
      </div>
      {state.loading ? (
        <div className="flex items-center gap-2 px-6 py-5 text-xs text-tertiary-foreground">
          <Loader className="size-3.5 border-[1.5px]" />
          Loading accounts…
        </div>
      ) : state.error ? (
        <p className="px-6 py-5 text-xs text-tertiary-foreground">
          Accounts unavailable — {state.error}
        </p>
      ) : !state.accounts || state.accounts.length === 0 ? (
        <p className="px-6 py-5 text-xs text-tertiary-foreground">
          No connected accounts
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {state.accounts.map((a) => (
            <ZernioRow key={a.id} account={a} />
          ))}
        </ul>
      )}
    </section>
  );
}

// ── main ────────────────────────────────────────────────────────────────────

// Section tabs on the detail page. "General information" holds the access card
// (complimentary tester status + who invited it, CON-334), profile, users,
// Zernio accounts and token cost; "Recent activity" the activity card;
// "Emails" the per-tenant email log (CON-192); "Billing" the subscriptions,
// comp/exempt flag and webhook log (CON-327); "Profit & loss" whether the
// tenant makes money (CON-433); "Feedback" what its users sent.
const DETAIL_TABS = [
  "General information",
  "Recent activity",
  "Emails",
  "Billing",
  "Profit & loss",
  "Feedback",
] as const;

// Deep-link keys for ?tab=, where the lower-cased label won't do.
const TAB_KEYS: Partial<Record<(typeof DETAIL_TABS)[number], string>> = {
  "Profit & loss": "pnl",
};

// Stable, consistently-derived ids linking each tab to its panel (ARIA).
const tabId = (i: number) => `tenant-tab-${i}`;
const tabPanelId = (i: number) => `tenant-tabpanel-${i}`;

export function TenantDetail() {
  const [id, setId] = useState<string | null>(null);
  const [data, setData] = useState<DetailResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activity, setActivity] = useState<ActivityState>({ loading: true });
  const [users, setUsers] = useState<UsersState>({ loading: true });
  const [zernio, setZernio] = useState<ZernioState>({ loading: true });
  const [tab, setTab] = useState(0);

  // Resolve the tenant id from the URL after mount (see tenantIdFromLocation).
  useEffect(() => {
    // Client-only URL read (avoids a hydration mismatch vs. the static shell).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setId(tenantIdFromLocation());
    // ?tab=billing deep-links a tab (e.g. from the /billing attention list).
    const wanted = new URLSearchParams(window.location.search).get("tab");
    const i = DETAIL_TABS.findIndex((label) => (TAB_KEYS[label] ?? label.toLowerCase()) === wanted);
    if (i >= 0) setTab(i);
  }, []);

  // Load the tenant detail + recent activity once the id is known.
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const enc = encodeURIComponent(id);

    fetch(`/api/tenants/${enc}`, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`request failed (${r.status})`);
        return r.json();
      })
      .then((j: DetailResponse) => {
        setData(j);
        setError(null);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(e instanceof Error ? e.message : "Failed to load");
      });

    // Load the first page of events; the table lazy-loads older ones on scroll.
    // The chart series is always the dense 90-day window regardless of the page.
    fetch(`/api/tenants/${enc}/activity?limit=50`, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`request failed (${r.status})`);
        return r.json();
      })
      .then(
        (j: {
          activity: ActivityEvent[];
          series?: ActivityDay[];
          categories?: string[];
          hasMore?: boolean;
          available: boolean;
          error?: string;
        }) =>
          setActivity(
            j.available
              ? {
                  loading: false,
                  events: j.activity,
                  series: j.series,
                  categories: j.categories,
                  hasMore: j.hasMore,
                }
              : { loading: false, error: j.error ?? "unavailable" },
          ),
      )
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setActivity({
          loading: false,
          error: e instanceof Error ? e.message : "Failed to load",
        });
      });

    fetch(`/api/tenants/${enc}/users`, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`request failed (${r.status})`);
        return r.json();
      })
      .then((j: { users: TenantUser[]; available: boolean; error?: string }) =>
        setUsers(
          j.available
            ? { loading: false, users: j.users }
            : { loading: false, error: j.error ?? "unavailable" },
        ),
      )
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setUsers({
          loading: false,
          error: e instanceof Error ? e.message : "Failed to load",
        });
      });

    fetch(`/api/tenants/${enc}/zernio`, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`request failed (${r.status})`);
        return r.json();
      })
      .then(
        (j: {
          accounts: ZernioAccount[];
          available: boolean;
          error?: string;
        }) =>
          setZernio(
            j.available
              ? { loading: false, accounts: j.accounts }
              : { loading: false, error: j.error ?? "unavailable" },
          ),
      )
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setZernio({
          loading: false,
          error: e instanceof Error ? e.message : "Failed to load",
        });
      });

    return () => controller.abort();
  }, [id]);

  // refreshTenant re-reads the detail after an access change (complimentary on
  // or off, a tier move) so the header's tier chip and billing badge follow.
  // Each refresh claims a sequence number; only the latest may write, so a
  // slower, superseded response can't restore a stale chip or badge.
  const refreshSeqRef = useRef(0);
  const refreshTenant = useCallback(() => {
    if (!id) return;
    const seq = ++refreshSeqRef.current;
    fetch(`/api/tenants/${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? (r.json() as Promise<DetailResponse>) : null))
      .then((j) => {
        if (seq !== refreshSeqRef.current) return;
        if (j?.available && j.tenant) setData(j);
      })
      .catch(() => {});
  }, [id]);

  // Number keys 1..N jump straight to a tab (page-level, no focus needed).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) ||
          target.closest?.('[role="combobox"],[role="textbox"]'))
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const n = Number(e.key);
      if (Number.isInteger(n) && n >= 1 && n <= DETAIL_TABS.length) {
        e.preventDefault();
        setTab(n - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Resolving the id / first fetch in flight.
  if (!data && !error) {
    return (
      <Shell>
        <div className="flex items-center gap-2 text-sm text-tertiary-foreground">
          <Loader className="size-4" />
          Loading tenant…
        </div>
      </Shell>
    );
  }

  // Transport error, database unavailable, or unknown tenant — soft states.
  if (error || !data?.available || data.found === false || !data.tenant) {
    const message =
      error ||
      (data && !data.available
        ? data.error || "Ogen database not reachable"
        : "This tenant could not be found.");
    return (
      <Shell>
        <div>
          <h1 className="text-2xl font-display font-medium">Tenant</h1>
          <p className="text-xs text-tertiary-foreground">{message}</p>
        </div>
      </Shell>
    );
  }

  const t = data.tenant;

  return (
    <main className="flex-1 overflow-auto flex flex-col">
      <header className="h-20 border-b border-border flex items-center gap-4 px-6 shrink-0">
        <Button
          asChild
          variant="ghost"
          size="smIcon"
          aria-label="Back to tenants"
        >
          <Link href="/tenants">
            <ArrowLeftIcon className="size-4" />
          </Link>
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-display font-medium">
              {t.name}
            </h1>
            <p className="truncate font-mono text-xs text-tertiary-foreground">
              {t.slug}
            </p>
          </div>

          {/* Tier chip next to the title, then the tenant's groups. */}
          {t.tier && (
            <LabelChip
              label={t.tier.name}
              color={t.tier.color}
              className="shrink-0"
            />
          )}

          {t.groups && t.groups.length > 0 && (
            <GroupChips groups={t.groups} />
          )}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          {t.billingStatus && (
            <button
              type="button"
              onClick={() => setTab(3)}
              title="Open the Billing tab"
              className="cursor-pointer"
            >
              <BillingStatusBadge status={t.billingStatus} />
            </button>
          )}
          <StatusLabel status={t.status} />
        </div>
      </header>

      <div className="p-6 space-y-6">
        {/* Section tabs */}
        <div
          role="tablist"
          className="flex gap-6 overflow-x-auto border-b border-border"
        >
          {DETAIL_TABS.map((label, i) => (
            <button
              key={label}
              id={tabId(i)}
              type="button"
              role="tab"
              aria-selected={i === tab}
              aria-controls={tabPanelId(i)}
              aria-keyshortcuts={String(i + 1)}
              onClick={() => setTab(i)}
              className={cn(
                "relative -mb-px flex shrink-0 items-center gap-2 border-b-2 py-3 text-sm whitespace-nowrap transition-colors outline-none cursor-pointer",
                i === tab
                  ? "border-foreground font-semibold text-foreground"
                  : "border-transparent font-medium text-tertiary-foreground hover:text-secondary-foreground",
              )}
            >
              {label}
              {/* Dim keyboard-shortcut hint (press 1 / 2 / 3). */}
              <span
                aria-hidden
                className="inline-flex size-4 items-center justify-center rounded-[3px] border border-border text-[10px] font-normal text-tertiary-foreground"
              >
                {i + 1}
              </span>
            </button>
          ))}
        </div>

        {tab === 0 && (
          <div
            role="tabpanel"
            id={tabPanelId(0)}
            aria-labelledby={tabId(0)}
            tabIndex={0}
            className="space-y-6"
          >
            <AccessCard tenant={t} onChanged={refreshTenant} />

            <ProfileCard tenant={t} />

            <TenantLifecycleCard tenantId={t.id} />

            {/* Users and Zernio side by side on large screens (equal height,
                matched to the taller card via the grid's default stretch); a
                single stacked column on small ones. */}
            <div className="grid gap-6 lg:grid-cols-2">
              <UsersSection state={users} total={t.users} />
              <ZernioSection state={zernio} total={t.zernioProfiles} />
            </div>

            <DailyTokenCostChart tenantId={t.id} />
          </div>
        )}

        {tab === 1 && (
          <div
            role="tabpanel"
            id={tabPanelId(1)}
            aria-labelledby={tabId(1)}
            tabIndex={0}
          >
            <ActivityCard
              state={activity}
              endpoint={`/api/tenants/${encodeURIComponent(t.id)}/activity`}
            />
          </div>
        )}

        {tab === 2 && (
          <div
            role="tabpanel"
            id={tabPanelId(2)}
            aria-labelledby={tabId(2)}
            tabIndex={0}
          >
            <EmailsCard tenantId={t.id} />
          </div>
        )}

        {tab === 3 && (
          <div
            role="tabpanel"
            id={tabPanelId(3)}
            aria-labelledby={tabId(3)}
            tabIndex={0}
          >
            <TenantBillingCard tenantId={t.id} />
          </div>
        )}

        {tab === 4 && (
          <div
            role="tabpanel"
            id={tabPanelId(4)}
            aria-labelledby={tabId(4)}
            tabIndex={0}
          >
            <TenantPnlTab tenant={t} />
          </div>
        )}

        {tab === 5 && (
          <div
            role="tabpanel"
            id={tabPanelId(5)}
            aria-labelledby={tabId(5)}
            tabIndex={0}
          >
            <TenantFeedbackTab tenantId={t.id} />
          </div>
        )}
      </div>
    </main>
  );
}
