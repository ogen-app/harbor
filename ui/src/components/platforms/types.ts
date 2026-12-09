// Shape of the /api/platforms surface. Mirrors the Go handler DTOs
// (ogenplatforms.Platform + GlobalLimits). This is the social-platform catalog
// Ogen publishes to (CON-292/293); the list is fetched with
// include_disabled=true so disabled platforms are visible and can be toggled on.
//
// Writes are whole-resource: Create/Update send the full Platform back, so the
// object held from the list round-trips through an edit (and a reorder) without
// losing a field. Constraint blocks are nullable — null means "no limits of
// this kind configured".
export interface PlatformUsage {
  connectedAccounts: number;
  scheduledPosts: number;
}

export interface ImageConstraints {
  maxFileSizeBytes: number;
  allowedFormats: string[] | null;
  animatedGifSupported: boolean;
  maxAttachmentsPerPost: number;
  maxAltTextChars: number;
}

export interface VideoConstraints {
  maxFileSizeBytes: number;
  allowedFormats: string[] | null;
  maxDurationSeconds: number;
  minDurationSeconds: number;
  maxWidth: number;
  maxHeight: number;
  allowedAspectRatios: string[] | null;
  maxAttachmentsPerPost: number;
  requiresVideoTitle: boolean;
}

export interface PdfConstraints {
  maxFileSizeBytes: number;
  allowedFormats: string[] | null;
  maxPages: number;
  maxAttachmentsPerPost: number;
}

export interface TextConstraints {
  maxContentChars: number;
  maxTitleChars: number;
  // slug -> char override. null/absent when no per-post-type overrides exist.
  perPostType: Record<string, number> | null;
}

// A pixel size; Ogen takes 1..8192 for each side.
export interface Canvas {
  width: number;
  height: number;
}

export type ConnectMode = "oauth" | "telegram_bot";

// How a platform connects and what Ogen can do with its posts.
export interface PlatformCapabilities {
  connectMode: ConnectMode;
  analyticsSupported: boolean;
  liveEditSupported: boolean;
}

// Which workspaces can use an enabled platform. No ids means every workspace.
export interface PlatformAudience {
  allowedGroupIds: string[];
}

// What every platform had before capabilities existed; also the defaults for a
// new platform.
export const DEFAULT_CAPABILITIES: PlatformCapabilities = {
  connectMode: "oauth",
  analyticsSupported: true,
  liveEditSupported: false,
};

export interface Platform {
  id: string;
  name: string;
  // Zernio wire slug (e.g. "twitter", "linkedin"); also keys the brand icon.
  zernioId: string;
  enabled: boolean;
  connectSupported: boolean;
  cadence: string;
  constraints: string;
  // slug -> display label. May be null/absent when a platform has none yet.
  postTypes: Record<string, string> | null;
  // Zernio-publishable subset of the post-type slugs.
  supportedPostTypes: string[] | null;
  sortOrder: number;
  imageConstraints: ImageConstraints | null;
  videoConstraints: VideoConstraints | null;
  pdfConstraints: PdfConstraints | null;
  textConstraints: TextConstraints | null;
  // slug -> recommended artwork size, for media-bearing post types only. A slug
  // with no entry has no recommendation. Sending null keeps the stored
  // canvases; an empty object clears them.
  postTypeCanvases: Record<string, Canvas> | null;
  // Always set on reads. Sending null keeps the stored values, which is what a
  // save does when it couldn't load what it would need to change them.
  capabilities: PlatformCapabilities | null;
  audience: PlatformAudience | null;
  usage: PlatformUsage;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformsListResponse {
  // false when Ogen's platform-admin gRPC surface is unconfigured/unreachable —
  // the page renders a soft "unavailable" state rather than an error.
  available: boolean;
  platforms: Platform[];
}

// The five cross-platform ceilings a per-platform limit can't exceed.
export interface GlobalLimits {
  maxImageUploadBytes: number;
  maxPdfUploadBytes: number;
  maxVideoUploadBytes: number;
  maxAltTextChars: number;
  maxThreadSegments: number;
}

export interface GlobalLimitsResponse {
  available: boolean;
  limits: GlobalLimits;
}
