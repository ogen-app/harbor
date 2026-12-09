"use client";

import { useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  PencilEdit02Icon,
  PlusSignSquareIcon,
} from "@hugeicons/core-free-icons";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerDescription,
} from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import {
  Field,
  Toggle,
  NumberField,
  ByteField,
  TagsField,
  FIELD_GRID,
} from "./fields";
import { CanvasField } from "./CanvasField";
import { AudienceField, type AudienceMode } from "./AudienceField";
import { resolveGroups } from "./availability";
import type { AudienceCatalog } from "@/components/announcements/AudiencePicker";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  ARTWORK_POST_TYPES,
  checkCanvas,
  draftOf,
  toCanvas,
  type CanvasDraft,
} from "./canvas";
import {
  DEFAULT_CAPABILITIES,
  type Canvas,
  type ConnectMode,
  type Platform,
  type PlatformAudience,
  type PlatformCapabilities,
} from "./types";
import type {
  ImageConstraints,
  VideoConstraints,
  PdfConstraints,
  TextConstraints,
} from "./types";

type Mode = "create" | "edit";

// A post type as edited in the form: slug + display label + whether it's a
// Zernio-publishable type + its recommended canvas. On submit these fan out
// into the Platform's post_types map, its supported_post_types subset and its
// post_type_canvases. The canvas lives on the row so it follows a renamed slug
// and goes with a removed one.
interface PostTypeRow {
  slug: string;
  label: string;
  publishable: boolean;
  canvas: CanvasDraft;
}

// Top-level tabs — one per former column.
const FORM_TABS = ["Identity", "Post types", "Media & text limits"] as const;
type FormTab = (typeof FORM_TABS)[number];

const MEDIA_TABS = ["Image", "Video", "PDF", "Text"] as const;
type MediaTab = (typeof MEDIA_TABS)[number];

const emptyImage = (): ImageConstraints => ({
  maxFileSizeBytes: 0,
  allowedFormats: [],
  animatedGifSupported: false,
  maxAttachmentsPerPost: 0,
  maxAltTextChars: 0,
});
const emptyVideo = (): VideoConstraints => ({
  maxFileSizeBytes: 0,
  allowedFormats: [],
  maxDurationSeconds: 0,
  minDurationSeconds: 0,
  maxWidth: 0,
  maxHeight: 0,
  allowedAspectRatios: [],
  maxAttachmentsPerPost: 0,
  requiresVideoTitle: false,
});
const emptyPdf = (): PdfConstraints => ({
  maxFileSizeBytes: 0,
  allowedFormats: [],
  maxPages: 0,
  maxAttachmentsPerPost: 0,
});
const emptyText = (): TextConstraints => ({
  maxContentChars: 0,
  maxTitleChars: 0,
  perPostType: {},
});

// A block is "empty" when it carries no actual limits — every numeric field is
// 0, every list is empty, every flag is off. Such a block is sent as null so a
// platform with no configured limits of that kind stays null through a
// whole-resource update rather than being materialized as zeros.
const listLen = (a: string[] | null | undefined) => a?.length ?? 0;
const imageEmpty = (c: ImageConstraints): boolean =>
  c.maxFileSizeBytes === 0 &&
  listLen(c.allowedFormats) === 0 &&
  !c.animatedGifSupported &&
  c.maxAttachmentsPerPost === 0 &&
  c.maxAltTextChars === 0;
const videoEmpty = (c: VideoConstraints): boolean =>
  c.maxFileSizeBytes === 0 &&
  listLen(c.allowedFormats) === 0 &&
  c.maxDurationSeconds === 0 &&
  c.minDurationSeconds === 0 &&
  c.maxWidth === 0 &&
  c.maxHeight === 0 &&
  listLen(c.allowedAspectRatios) === 0 &&
  c.maxAttachmentsPerPost === 0 &&
  !c.requiresVideoTitle;
const pdfEmpty = (c: PdfConstraints): boolean =>
  c.maxFileSizeBytes === 0 &&
  listLen(c.allowedFormats) === 0 &&
  c.maxPages === 0 &&
  c.maxAttachmentsPerPost === 0;
const textEmpty = (c: TextConstraints): boolean =>
  c.maxContentChars === 0 &&
  c.maxTitleChars === 0 &&
  Object.keys(c.perPostType ?? {}).length === 0;

function toRows(p?: Platform): PostTypeRow[] {
  if (!p?.postTypes) return [];
  const supported = new Set(p.supportedPostTypes ?? []);
  return Object.entries(p.postTypes).map(([slug, label]) => ({
    slug,
    label,
    publishable: supported.has(slug),
    canvas: draftOf(p.postTypeCanvases?.[slug]),
  }));
}

interface PlatformDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: Mode;
  // The platform being edited (edit mode only).
  platform?: Platform;
  // The tenant group catalog the allowlist picks from.
  catalog: AudienceCatalog;
  onSaved: (name: string, created: boolean) => void;
}

// True when the stored or about-to-be-saved row lets every workspace use the
// platform right now.
function openToAll(enabled: boolean, audience: PlatformAudience | null) {
  return enabled && (audience?.allowedGroupIds ?? []).length === 0;
}

// PlatformDialog is the whole-resource Add/Edit form, presented as a right-side
// drawer (matching /tier-entitlements). The body lives in PlatformForm, which
// Radix mounts fresh each open — so it seeds from the current platform without
// an effect and resets between opens (mirrors CatalogDialog/SecretDialog). The
// drawer fills the screen height; its middle scrolls, with one tab per area
// (identity+guidance / post types / media & text limits).
export function PlatformDialog({
  open,
  onOpenChange,
  mode,
  platform,
  catalog,
  onSaved,
}: PlatformDialogProps) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent className="max-w-[min(54rem,calc(100vw-2.5rem))] gap-0 p-0">
        <PlatformForm
          mode={mode}
          platform={platform}
          catalog={catalog}
          onCancel={() => onOpenChange(false)}
          onSaved={(n, created) => {
            onSaved(n, created);
            onOpenChange(false);
          }}
        />
      </DrawerContent>
    </Drawer>
  );
}

function PlatformForm({
  mode,
  platform,
  catalog,
  onCancel,
  onSaved,
}: {
  mode: Mode;
  platform?: Platform;
  catalog: AudienceCatalog;
  onCancel: () => void;
  onSaved: (name: string, created: boolean) => void;
}) {
  // Identity — name + zernioId are immutable once created (identity tied to the
  // Zernio wire), so they're disabled on edit and simply round-trip unchanged.
  const [name, setName] = useState(() => platform?.name ?? "");
  const [zernioId, setZernioId] = useState(() => platform?.zernioId ?? "");
  const [connectSupported, setConnectSupported] = useState(
    () => platform?.connectSupported ?? false,
  );
  // On Add, enabled defaults OFF (Ogen creates platforms disabled — the flow is
  // add → verify the slug connects → toggle on). On Edit it reflects the stored
  // value.
  const [enabled, setEnabled] = useState(() => platform?.enabled ?? false);
  const [sortOrder, setSortOrder] = useState(() => platform?.sortOrder ?? 0);

  // Capabilities and the group allowlist. Every platform before Telegram used
  // the defaults, so a row Ogen sends without them reads as those.
  const [capabilities, setCapabilities] = useState<PlatformCapabilities>(
    () => platform?.capabilities ?? DEFAULT_CAPABILITIES,
  );
  const [audienceMode, setAudienceMode] = useState<AudienceMode>(() =>
    (platform?.audience?.allowedGroupIds ?? []).length > 0 ? "groups" : "all",
  );
  const [groupIds, setGroupIds] = useState<string[]>(
    () => platform?.audience?.allowedGroupIds ?? [],
  );
  // A save that would open the platform to every workspace waits here for the
  // operator to confirm.
  const [pendingBody, setPendingBody] = useState<Platform | null>(null);

  // Guidance (AI prose)
  const [cadence, setCadence] = useState(() => platform?.cadence ?? "");
  const [constraintsProse, setConstraintsProse] = useState(
    () => platform?.constraints ?? "",
  );

  // Post types
  const [postTypes, setPostTypes] = useState<PostTypeRow[]>(() =>
    toRows(platform),
  );

  // Media/text constraints (materialized so every tab has fields; a platform
  // with no such block starts from zeros).
  const [image, setImage] = useState<ImageConstraints>(
    () =>
      platform?.imageConstraints
        ? { ...emptyImage(), ...platform.imageConstraints }
        : emptyImage(),
  );
  const [video, setVideo] = useState<VideoConstraints>(
    () => platform?.videoConstraints ?? emptyVideo(),
  );
  const [pdf, setPdf] = useState<PdfConstraints>(
    () => platform?.pdfConstraints ?? emptyPdf(),
  );
  const [text, setText] = useState<TextConstraints>(
    () => platform?.textConstraints ?? emptyText(),
  );

  const [formTab, setFormTab] = useState<FormTab>("Identity");
  const [mediaTab, setMediaTab] = useState<MediaTab>("Image");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const identityLocked = mode === "edit";

  const setPostType = (i: number, patch: Partial<PostTypeRow>) =>
    setPostTypes((rows) =>
      rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)),
    );
  const addPostType = () =>
    setPostTypes((rows) => [
      ...rows,
      { slug: "", label: "", publishable: false, canvas: draftOf() },
    ]);
  const removePostType = (i: number) =>
    setPostTypes((rows) => rows.filter((_, idx) => idx !== i));

  const setPerPostType = (slug: string, chars: number) =>
    setText((t) => ({
      ...t,
      perPostType: { ...(t.perPostType ?? {}), [slug]: chars },
    }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedSlug = zernioId.trim();
    if (!trimmedName) {
      setError("Display name is required.");
      setFormTab("Identity");
      return;
    }
    if (!trimmedSlug) {
      setError("Zernio slug is required.");
      setFormTab("Identity");
      return;
    }

    // Fan the post-type rows back into the map + publishable subset, dropping
    // blank slugs. Duplicate slugs would silently collapse (later rows
    // overwriting labels / publishable state), so reject them up front.
    const validRows = postTypes.filter((r) => r.slug.trim());
    const trimmedSlugs = validRows.map((r) => r.slug.trim());
    const dupe = trimmedSlugs.find((s, i) => trimmedSlugs.indexOf(s) !== i);
    if (dupe) {
      setError(`Duplicate post-type slug “${dupe}”. Slugs must be unique.`);
      setFormTab("Post types");
      return;
    }
    const postTypesMap: Record<string, string> = {};
    const supported: string[] = [];
    for (const r of validRows) {
      const slug = r.slug.trim();
      postTypesMap[slug] = r.label.trim() || slug;
      if (r.publishable) supported.push(slug);
    }
    const slugSet = new Set(Object.keys(postTypesMap));

    // Canvases for post types that take artwork; a row with both sides empty
    // has no recommendation and is left out. Rows of other types keep no
    // canvas (Ogen rejects one on them).
    const postTypeCanvases: Record<string, Canvas> = {};
    for (const r of validRows) {
      const slug = r.slug.trim();
      if (!ARTWORK_POST_TYPES.has(slug)) continue;
      const issue = checkCanvas(slug, r.canvas, video);
      if (issue?.level === "error") {
        setError(`Canvas for “${slug}”: ${issue.message}`);
        setFormTab("Post types");
        return;
      }
      const canvas = toCanvas(r.canvas);
      if (canvas) postTypeCanvases[slug] = canvas;
    }

    // per_post_type overrides only for current post types with a non-zero value
    // (Ogen rejects an override whose slug isn't a post type).
    const perPostType: Record<string, number> = {};
    for (const [slug, chars] of Object.entries(text.perPostType ?? {})) {
      if (slugSet.has(slug) && chars > 0) perPostType[slug] = chars;
    }

    // Keep nullable blocks null unless they actually carry limits: an
    // all-zero/empty block means "no limits configured", so send null rather
    // than materializing a zeroed record (which would turn a previously-null
    // block into zeros on a whole-resource update).
    // The allowlist is only written once the group catalog loaded: until then
    // the form can't show or check it, so null keeps the stored list.
    let audience: PlatformAudience | null = null;
    if (!catalog.loading && catalog.available) {
      if (audienceMode === "groups") {
        if (groupIds.length === 0) {
          setError("Pick at least one group, or choose Every workspace.");
          setFormTab("Identity");
          return;
        }
        const known = new Set(catalog.groups.map((g) => g.id));
        if (groupIds.some((id) => !known.has(id))) {
          setError(
            "A group in the list was deleted in Tiers & groups. Remove it, then save.",
          );
          setFormTab("Identity");
          return;
        }
      }
      audience = {
        allowedGroupIds: audienceMode === "groups" ? groupIds : [],
      };
    }

    const finalText: TextConstraints = { ...text, perPostType };
    const body: Platform = {
      id: platform?.id ?? "",
      name: trimmedName,
      zernioId: trimmedSlug,
      enabled,
      connectSupported,
      cadence: cadence.trim(),
      constraints: constraintsProse.trim(),
      postTypes: postTypesMap,
      supportedPostTypes: supported,
      sortOrder,
      imageConstraints: imageEmpty(image) ? null : image,
      videoConstraints: videoEmpty(video) ? null : video,
      pdfConstraints: pdfEmpty(pdf) ? null : pdf,
      textConstraints: textEmpty(finalText) ? null : finalText,
      postTypeCanvases,
      capabilities,
      audience,
      // Read-only server fields; ignored on write but required by the type.
      usage: platform?.usage ?? { connectedAccounts: 0, scheduledPosts: 0 },
      createdAt: platform?.createdAt ?? "",
      updatedAt: platform?.updatedAt ?? "",
    };

    // Opening the platform to every workspace asks first, whichever control got
    // it there (turning Enabled on, or switching to Every workspace).
    const stored = platform ?? null;
    const opensNow = openToAll(enabled, audience ?? stored?.audience ?? null);
    const wasOpen = stored
      ? openToAll(stored.enabled, stored.audience)
      : false;
    if (opensNow && !wasOpen) {
      setError(null);
      setPendingBody(body);
      return;
    }
    await send(body);
  };

  const send = async (body: Platform) => {
    setPendingBody(null);
    setSubmitting(true);
    setError(null);
    try {
      const isCreate = mode === "create";
      const url = isCreate
        ? "/api/platforms"
        : `/api/platforms/${encodeURIComponent(platform!.id)}`;
      const res = await fetch(url, {
        method: isCreate ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const detail = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(detail?.error || `Request failed (${res.status})`);
      }
      onSaved(body.name, res.status === 201);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save platform.");
      setSubmitting(false);
    }
  };

  const title =
    mode === "edit"
      ? `Edit ${platform?.name?.trim() || "platform"}`
      : "New platform";

  return (
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
      {/* Header (fixed) — pr-12 clears the drawer's close button. */}
      <div className="shrink-0 px-6 pt-6 pr-12">
        <DrawerTitle className="flex items-center gap-2">
          <HugeiconsIcon
            icon={mode === "edit" ? PencilEdit02Icon : PlusSignSquareIcon}
            className="size-5 text-tertiary-foreground"
          />
          {title}
        </DrawerTitle>
        <DrawerDescription className="mt-1">
          {mode === "edit"
            ? "Update this platform’s post types, media/text limits, guidance, availability, and enabled state."
            : "Add a platform. It starts disabled — verify the Zernio slug connects, then enable it from the list."}
        </DrawerDescription>
      </div>

      {/* Pale full-bleed divider under the description. */}
      <div className="mt-4 shrink-0 border-b border-border" />

      {/* Top-level tabs (fixed) */}
      <div className="shrink-0 px-6 pt-4">
        <div role="tablist" className="flex gap-6 border-b border-border">
          {FORM_TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={t === formTab}
              onClick={() => setFormTab(t)}
              className={cn(
                "relative -mb-px border-b-2 py-2.5 text-sm whitespace-nowrap transition-colors outline-none",
                t === formTab
                  ? "border-foreground font-semibold text-foreground"
                  : "border-transparent font-medium text-tertiary-foreground hover:text-secondary-foreground",
              )}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        {/* ── Tab: Identity & guidance ─────────────────────────────── */}
        {formTab === "Identity" && (
          <div className="grid gap-5">
            <div className={FIELD_GRID}>
              <Field
                label="Display name"
                htmlFor="pf-name"
                hint={
                  identityLocked ? "Set at creation — can’t be changed." : undefined
                }
              >
                <Input
                  id="pf-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. LinkedIn"
                  autoComplete="off"
                  disabled={identityLocked}
                />
              </Field>
              <Field
                label="Zernio slug"
                htmlFor="pf-slug"
                hint={
                  identityLocked
                    ? "Set at creation — can’t be changed."
                    : "The Zernio wire id (e.g. linkedin, twitter)."
                }
              >
                <Input
                  id="pf-slug"
                  value={zernioId}
                  onChange={(e) => setZernioId(e.target.value)}
                  placeholder="e.g. linkedin"
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono"
                  disabled={identityLocked}
                />
              </Field>
            </div>
            <div className={FIELD_GRID}>
              <NumberField
                label="Sort order"
                value={sortOrder}
                onChange={setSortOrder}
                hint="Lower sorts first. Drag rows in the list to reorder too."
              />
            </div>

            <Section
              title="Guidance"
              subtitle="Prose hints used by AI content generation."
            >
              <Field label="Cadence" htmlFor="pf-cadence">
                <textarea
                  id="pf-cadence"
                  value={cadence}
                  onChange={(e) => setCadence(e.target.value)}
                  rows={2}
                  placeholder="e.g. 3–5 posts per week, mornings"
                  className="w-full resize-y rounded-none border-b border-quaternary bg-input px-4 py-2 text-sm text-foreground outline-none focus:border-foreground"
                />
              </Field>
              <Field label="Constraints" htmlFor="pf-constraints">
                <textarea
                  id="pf-constraints"
                  value={constraintsProse}
                  onChange={(e) => setConstraintsProse(e.target.value)}
                  rows={2}
                  placeholder="e.g. Keep it professional; no hashtags"
                  className="w-full resize-y rounded-none border-b border-quaternary bg-input px-4 py-2 text-sm text-foreground outline-none focus:border-foreground"
                />
              </Field>
            </Section>

            {/* Capabilities — how the platform behaves, not who sees it, so
                it sits outside the golden Availability callout. */}
            <Section
              title="Capabilities"
              subtitle="How this platform connects and what Ogen can do with its posts."
            >
              <div className={FIELD_GRID}>
                <Field
                  label="Connect method"
                  htmlFor="pf-connect-mode"
                  hint={
                    <>
                      How workspaces connect accounts. Telegram bot: the
                      workspace makes Zernio’s bot an admin of a channel or
                      group.
                      {!connectSupported &&
                        " Turn on Connect supported to change it."}
                    </>
                  }
                >
                  <select
                    id="pf-connect-mode"
                    value={capabilities.connectMode}
                    disabled={!connectSupported}
                    onChange={(e) =>
                      setCapabilities((c) => ({
                        ...c,
                        connectMode: e.target.value as ConnectMode,
                      }))
                    }
                    className="h-10 w-full rounded-none border-b border-quaternary bg-input px-4 text-sm font-medium text-foreground outline-none focus:border-foreground disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <option value="oauth">Sign-in (OAuth)</option>
                    <option value="telegram_bot">Telegram bot</option>
                  </select>
                </Field>
                <div className="grid gap-3.5 pt-5">
                  <Toggle
                    checked={capabilities.analyticsSupported}
                    onChange={(v) =>
                      setCapabilities((c) => ({ ...c, analyticsSupported: v }))
                    }
                    label="Post analytics"
                    description="Ask Zernio for post and follower stats. Turn off for networks that share none (Telegram)."
                  />
                  <Toggle
                    checked={capabilities.liveEditSupported}
                    onChange={(v) =>
                      setCapabilities((c) => ({ ...c, liveEditSupported: v }))
                    }
                    label="Edit after publishing"
                    description="Let workspaces change a published post from Ogen (Telegram only today)."
                  />
                </div>
              </div>
            </Section>

            {/* Availability — pinned to the bottom of the tab and set on a
                golden callout to flag that these controls gate who can use
                the platform and whether it can be connected and published to. */}
            <section className="rounded-lg border border-amber-500/40 bg-amber-400/10 p-4">
              <div className="mb-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-amber-700">
                  Availability
                </h3>
                <p className="mt-0.5 text-xs text-tertiary-foreground">
                  Controls who can use this platform and whether it can be
                  connected and published to. Change with care.
                </p>
              </div>
              <AudienceField
                catalog={catalog}
                mode={audienceMode}
                groupIds={groupIds}
                onModeChange={setAudienceMode}
                onGroupIdsChange={setGroupIds}
              />
              <div className="my-4 border-t border-amber-500/40" />
              <div className="grid gap-3.5">
                <Toggle
                  checked={connectSupported}
                  onChange={setConnectSupported}
                  variant="success"
                  label="Connect supported"
                  description="Whether operators can connect and manage accounts for this platform."
                />
                <Toggle
                  checked={enabled}
                  onChange={setEnabled}
                  variant="success"
                  label="Enabled"
                  description="Whether the platform is active and available for publishing. Turn off to retire it without deleting."
                />
              </div>
            </section>
          </div>
        )}

        {/* ── Tab: Post types ──────────────────────────────────────── */}
        {formTab === "Post types" && (
          <Section
            title="Post types"
            subtitle="Slug → label. Mark the Zernio-publishable ones. Canvas is the recommended artwork size in px, used by the Figma plugin and the composer; leave it empty for no recommendation."
          >
            <div className="grid gap-2">
              {postTypes.length === 0 && (
                <p className="text-xs text-tertiary-foreground">
                  No post types yet.
                </p>
              )}
              {postTypes.map((row, i) => {
                const slug = row.slug.trim();
                const takesArtwork = ARTWORK_POST_TYPES.has(slug);
                const issue = takesArtwork
                  ? checkCanvas(slug, row.canvas, video)
                  : null;
                return (
                  <div key={i} className="grid gap-1">
                    {/* Two groups so a narrow drawer wraps the canvas and the
                        remove button under the slug/label/publishable line
                        instead of squeezing the text inputs. */}
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex min-w-0 flex-1 basis-64 items-center gap-2">
                        <Input
                          aria-label={`Post type ${i + 1} slug`}
                          value={row.slug}
                          onChange={(e) => setPostType(i, { slug: e.target.value })}
                          placeholder="slug"
                          className="font-mono"
                          autoComplete="off"
                          spellCheck={false}
                        />
                        <Input
                          aria-label={`Post type ${i + 1} label`}
                          value={row.label}
                          onChange={(e) => setPostType(i, { label: e.target.value })}
                          placeholder="Label"
                          autoComplete="off"
                        />
                        <span className="flex shrink-0 items-center gap-2 text-xs text-secondary-foreground">
                          <Switch
                            checked={row.publishable}
                            onChange={(v) => setPostType(i, { publishable: v })}
                            label={`Publishable — post type ${i + 1}`}
                          />
                          Publishable
                        </span>
                      </div>
                      <div className="ml-auto flex min-w-0 max-w-full items-center gap-2">
                        <div className="flex w-[17.5rem] min-w-0 max-w-full justify-end">
                          {takesArtwork ? (
                            <CanvasField
                              slug={slug}
                              value={row.canvas}
                              onChange={(canvas) => setPostType(i, { canvas })}
                              invalid={issue?.level === "error"}
                            />
                          ) : (
                            <span className="w-full pl-2 text-xs text-tertiary-foreground">
                              {slug ? "No artwork" : "Canvas after a slug is set"}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => removePostType(i)}
                          aria-label={`Remove post type ${i + 1}`}
                          className="shrink-0 rounded-xs p-1.5 text-tertiary-foreground transition-colors hover:bg-secondary hover:text-destructive"
                        >
                          <TrashIcon className="size-4" />
                        </button>
                      </div>
                    </div>
                    {issue && (
                      <p
                        className={cn(
                          "text-right text-xs",
                          issue.level === "error"
                            ? "text-destructive"
                            : "text-amber-700",
                        )}
                      >
                        {issue.message}
                      </p>
                    )}
                  </div>
                );
              })}
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addPostType}
                >
                  <PlusIcon className="size-4" weight="bold" />
                  Add post type
                </Button>
              </div>
            </div>
          </Section>
        )}

        {/* ── Tab: Media & text limits ─────────────────────────────── */}
        {formTab === "Media & text limits" && (
          <div className="grid gap-4">
            <div role="tablist" className="flex gap-6 border-b border-border">
              {MEDIA_TABS.map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={t === mediaTab}
                  onClick={() => setMediaTab(t)}
                  className={cn(
                    "relative -mb-px border-b-2 py-2 text-sm whitespace-nowrap transition-colors outline-none",
                    t === mediaTab
                      ? "border-foreground font-semibold text-foreground"
                      : "border-transparent font-medium text-tertiary-foreground hover:text-secondary-foreground",
                  )}
                >
                  {t}
                </button>
              ))}
            </div>

            <div>
              {mediaTab === "Image" && (
                <div className={FIELD_GRID}>
                  <ByteField
                    label="Max file size"
                    bytes={image.maxFileSizeBytes}
                    onChange={(b) =>
                      setImage((c) => ({ ...c, maxFileSizeBytes: b }))
                    }
                    extraHint="Can't exceed the global image ceiling."
                  />
                  <NumberField
                    label="Max attachments per post"
                    value={image.maxAttachmentsPerPost}
                    onChange={(n) =>
                      setImage((c) => ({ ...c, maxAttachmentsPerPost: n }))
                    }
                  />
                  <NumberField
                    label="Max alt text (characters)"
                    value={image.maxAltTextChars}
                    onChange={(n) =>
                      setImage((c) => ({ ...c, maxAltTextChars: n }))
                    }
                    hint="0 = the platform takes no alt text, so none is sent. Can't exceed the global alt-text ceiling."
                  />
                  <TagsField
                    label="Allowed formats"
                    value={image.allowedFormats}
                    onChange={(f) =>
                      setImage((c) => ({ ...c, allowedFormats: f }))
                    }
                    placeholder="jpeg, png, webp, gif"
                    hint="Comma-separated."
                  />
                  <ToggleField label="Animated GIF">
                    <Toggle
                      checked={image.animatedGifSupported}
                      onChange={(v) =>
                        setImage((c) => ({ ...c, animatedGifSupported: v }))
                      }
                      label="Supported"
                    />
                  </ToggleField>
                </div>
              )}

              {mediaTab === "Video" && (
                <div className={FIELD_GRID}>
                  <ByteField
                    label="Max file size"
                    bytes={video.maxFileSizeBytes}
                    onChange={(b) =>
                      setVideo((c) => ({ ...c, maxFileSizeBytes: b }))
                    }
                    extraHint="Can't exceed the global video ceiling."
                  />
                  <TagsField
                    label="Allowed formats"
                    value={video.allowedFormats}
                    onChange={(f) =>
                      setVideo((c) => ({ ...c, allowedFormats: f }))
                    }
                    placeholder="mp4, mov, webm"
                    hint="Comma-separated."
                  />
                  <NumberField
                    label="Min duration (seconds)"
                    value={video.minDurationSeconds}
                    onChange={(n) =>
                      setVideo((c) => ({ ...c, minDurationSeconds: n }))
                    }
                  />
                  <NumberField
                    label="Max duration (seconds)"
                    value={video.maxDurationSeconds}
                    onChange={(n) =>
                      setVideo((c) => ({ ...c, maxDurationSeconds: n }))
                    }
                  />
                  <NumberField
                    label="Max width (px)"
                    value={video.maxWidth}
                    onChange={(n) => setVideo((c) => ({ ...c, maxWidth: n }))}
                  />
                  <NumberField
                    label="Max height (px)"
                    value={video.maxHeight}
                    onChange={(n) => setVideo((c) => ({ ...c, maxHeight: n }))}
                  />
                  <TagsField
                    label="Allowed aspect ratios"
                    value={video.allowedAspectRatios}
                    onChange={(r) =>
                      setVideo((c) => ({ ...c, allowedAspectRatios: r }))
                    }
                    placeholder="16:9, 9:16, 1:1, 4:5"
                    hint="Comma-separated."
                  />
                  <NumberField
                    label="Max attachments per post"
                    value={video.maxAttachmentsPerPost}
                    onChange={(n) =>
                      setVideo((c) => ({ ...c, maxAttachmentsPerPost: n }))
                    }
                  />
                  <ToggleField label="Video title">
                    <Toggle
                      checked={video.requiresVideoTitle}
                      onChange={(v) =>
                        setVideo((c) => ({ ...c, requiresVideoTitle: v }))
                      }
                      label="Required"
                    />
                  </ToggleField>
                </div>
              )}

              {mediaTab === "PDF" && (
                <div className={FIELD_GRID}>
                  <ByteField
                    label="Max file size"
                    bytes={pdf.maxFileSizeBytes}
                    onChange={(b) =>
                      setPdf((c) => ({ ...c, maxFileSizeBytes: b }))
                    }
                    extraHint="Can't exceed the global PDF ceiling."
                  />
                  <NumberField
                    label="Max pages"
                    value={pdf.maxPages}
                    onChange={(n) => setPdf((c) => ({ ...c, maxPages: n }))}
                  />
                  <TagsField
                    label="Allowed formats"
                    value={pdf.allowedFormats}
                    onChange={(f) => setPdf((c) => ({ ...c, allowedFormats: f }))}
                    placeholder="pdf"
                    hint="Comma-separated."
                  />
                  <NumberField
                    label="Max attachments per post"
                    value={pdf.maxAttachmentsPerPost}
                    onChange={(n) =>
                      setPdf((c) => ({ ...c, maxAttachmentsPerPost: n }))
                    }
                  />
                </div>
              )}

              {mediaTab === "Text" && (
                <div className="grid gap-5">
                  <div className={FIELD_GRID}>
                    <NumberField
                      label="Max content characters"
                      value={text.maxContentChars}
                      onChange={(n) =>
                        setText((c) => ({ ...c, maxContentChars: n }))
                      }
                    />
                    <NumberField
                      label="Max title characters"
                      value={text.maxTitleChars}
                      onChange={(n) =>
                        setText((c) => ({ ...c, maxTitleChars: n }))
                      }
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label>Per-post-type character overrides</Label>
                    {postTypes.filter((r) => r.slug.trim()).length === 0 ? (
                      <p className="text-xs text-tertiary-foreground">
                        Add post types in the Post types tab to set per-type
                        character limits.
                      </p>
                    ) : (
                      <div className="grid gap-2">
                        {postTypes
                          .filter((r) => r.slug.trim())
                          .map((r) => {
                            const slug = r.slug.trim();
                            return (
                              <div
                                key={slug}
                                className="flex items-center justify-between gap-3"
                              >
                                <span className="min-w-0 truncate text-sm text-secondary-foreground">
                                  {r.label.trim() || slug}{" "}
                                  <span className="font-mono text-xs text-tertiary-foreground">
                                    {slug}
                                  </span>
                                </span>
                                <Input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  aria-label={`Character override for ${slug}`}
                                  value={String(text.perPostType?.[slug] ?? 0)}
                                  onChange={(e) => {
                                    const n = Number(e.target.value);
                                    setPerPostType(
                                      slug,
                                      Number.isFinite(n) && n > 0
                                        ? Math.floor(n)
                                        : 0,
                                    );
                                  }}
                                  className="max-w-32"
                                />
                              </div>
                            );
                          })}
                        <p className="text-xs text-tertiary-foreground">
                          0 means no override — the max content limit applies.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Error (fixed, above footer) */}
      {error && (
        <div className="shrink-0 px-6 pt-3">
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        </div>
      )}

      {/* Footer (fixed) */}
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-6 py-4">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onCancel}
          disabled={submitting}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          variant="defaultInverted"
          size="sm"
          className="font-semibold"
          disabled={submitting}
        >
          {submitting
            ? "Saving…"
            : mode === "edit"
              ? "Save changes"
              : "Add platform"}
        </Button>
      </div>

      <OpenToAllDialog
        body={pendingBody}
        stored={platform}
        catalog={catalog}
        onCancel={() => setPendingBody(null)}
        onConfirm={(b) => void send(b)}
      />
    </form>
  );
}

// OpenToAllDialog confirms a save that makes the platform available to every
// workspace when the stored row wasn't. Cancel returns to the drawer with the
// edits kept.
function OpenToAllDialog({
  body,
  stored,
  catalog,
  onCancel,
  onConfirm,
}: {
  body: Platform | null;
  stored?: Platform;
  catalog: AudienceCatalog;
  onCancel: () => void;
  onConfirm: (body: Platform) => void;
}) {
  const name = body?.name || "This platform";
  const storedIds = stored?.audience?.allowedGroupIds ?? [];
  const now = !stored?.enabled
    ? "Disabled"
    : storedIds.length === 0
      ? "All workspaces"
      : "Only " +
        resolveGroups(storedIds, catalog.groups)
          .map((g) => g.name)
          .join(", ");
  return (
    <Dialog
      open={body !== null}
      onOpenChange={(o) => {
        if (!o) onCancel();
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Open {name} to every workspace?</DialogTitle>
          <DialogDescription>
            {name} becomes available to every workspace. Continue?
          </DialogDescription>
        </DialogHeader>
        <dl className="grid gap-1.5 rounded-md border border-border bg-secondary/30 px-4 py-3 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-tertiary-foreground">Now</dt>
            <dd className="text-right font-medium">{now}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-tertiary-foreground">After saving</dt>
            <dd className="text-right font-medium">All workspaces</dd>
          </div>
        </dl>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="defaultInverted"
            className="font-semibold"
            onClick={() => body && onConfirm(body)}
          >
            Make available to all
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Section is a titled group within a tab, with a small heading.
function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="grid gap-3">
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-tertiary-foreground">
          {title}
        </h3>
        {subtitle && (
          <p className="mt-0.5 text-xs text-tertiary-foreground">{subtitle}</p>
        )}
      </div>
      {children}
    </section>
  );
}

// ToggleField wraps a Toggle with a Label so it lines up with the labeled input
// in the adjacent grid column: the label sits on the label row and the switch
// sits at input height (h-10), keeping the row visually even.
function ToggleField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      <div className="flex h-10 items-center">{children}</div>
    </div>
  );
}
