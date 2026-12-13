// Package config loads Harbor's runtime configuration from the environment.
// Mirrors the ../ogen config convention: a single flat Config struct with
// envconfig tags + defaults, loaded once at boot via Load.
package config

import "github.com/kelseyhightower/envconfig"

type Config struct {
	// Addr is the listen address for the combined API + embedded UI server.
	// Ogen owns :9001; Harbor takes :9002 so both can run locally at once.
	Addr  string `envconfig:"ADDR"         default:":9002"`
	DSN   string `envconfig:"DATABASE_DSN" default:"postgres://harbor:harbor@localhost:5432/harbor?sslmode=disable"`
	Debug bool   `envconfig:"DEBUG"        default:"false"`

	// Structured logging (mirrors ogen CON-107). LogLevel is the minimum
	// emitted level (debug|info|warn|error; unknown/empty ⇒ info). LogFormat
	// selects the slog handler (json|text); empty resolves per-environment —
	// text when DEBUG=true (local ergonomics), JSON otherwise. See src/logging.
	LogLevel  string `envconfig:"LOG_LEVEL"  default:"info"`
	LogFormat string `envconfig:"LOG_FORMAT" default:""`

	// Connection-pool sizing for the shared bun/pgx pool.
	DBMaxOpenConns int `envconfig:"DB_MAX_OPEN_CONNS" default:"25"`
	DBMaxIdleConns int `envconfig:"DB_MAX_IDLE_CONNS" default:"5"`

	// ── External databases (owned by ../ogen; Harbor connects but NEVER
	// migrates them) ─────────────────────────────────────────────────────────
	// OgenDSN is Ogen's control-plane Postgres — Harbor reads/writes it to
	// operate on Ogen's data. AnalyticsDSN is Ogen's isolated analytics
	// database (TimescaleDB). Both defaults are the exact DSNs from ../ogen and
	// use its docker-compose service hostnames; running on the host, override to
	// localhost:5432 (ogen) and localhost:5433 (timescale). Empty disables the
	// connection.
	OgenDSN      string `envconfig:"OGEN_DATABASE_DSN" default:"postgres://ogen:ogen@postgres:5432/ogen?sslmode=disable"`
	AnalyticsDSN string `envconfig:"ANALYTICS_DSN"     default:"postgres://ogen:ogen@timescaledb:5432/ogen_analytics?sslmode=disable"`

	// Ogen's internal operator gRPC surface — how Harbor manages Ogen's
	// envelope-encrypted `secret` table without touching the DB (it goes through
	// Ogen's secrets.Store, reusing the crypto/allowlist/hot-reload). The Secrets
	// settings tab is enabled only when BOTH are set (matching Ogen's server,
	// which starts only when both are set); otherwise the tab renders
	// "unavailable". Both default empty so the feature is opt-in and never blocks
	// boot. OgenGRPCToken must match Ogen's GRPC_AUTH_TOKEN; it is sent as a
	// bearer token in gRPC metadata and never logged. Local host value is
	// localhost:9091 (Ogen's exposed port); in-cluster, the private hostname.
	OgenGRPCAddr  string `envconfig:"OGEN_GRPC_ADDR"  default:""`
	OgenGRPCToken string `envconfig:"OGEN_GRPC_TOKEN" default:""`

	// OgenAppBaseURL is Ogen's public app origin (Ogen's APP_BASE_URL, e.g.
	// https://app.getogen.com). The Billing page builds the free-month share link
	// from it ({OgenAppBaseURL}/signup?plan=<tier_id>, CON-327); empty hides it.
	OgenAppBaseURL string `envconfig:"OGEN_APP_BASE_URL" default:""`

	// SentryOrgURL is the Sentry organisation the Ogen apps report to (e.g.
	// https://ogen.sentry.io). The feedback item page links a report's trace
	// and session replay under it; empty shows the ids without links.
	SentryOrgURL string `envconfig:"SENTRY_ORG_URL" default:""`

	// HarborPublicURL is Harbor's own public origin (e.g.
	// https://harbor.getogen.com). The link-back card on a Linear issue
	// points at the inbox under it; empty skips the card.
	HarborPublicURL string `envconfig:"HARBOR_PUBLIC_URL" default:""`

	// The Linear integration of the feedback inbox. Harbor authenticates as
	// the Ogen Harbor OAuth app with client_credentials; empty id or secret
	// leaves Linear disconnected. LINEAR_WEBHOOK_SECRET verifies Linear's
	// webhook (empty rejects it), and LINEAR_JOBS runs the 6-hourly reconcile.
	LinearClientID      string `envconfig:"LINEAR_CLIENT_ID" default:""`
	LinearClientSecret  string `envconfig:"LINEAR_CLIENT_SECRET" default:""`
	LinearWebhookSecret string `envconfig:"LINEAR_WEBHOOK_SECRET" default:""`
	LinearJobs          bool   `envconfig:"LINEAR_JOBS" default:"true"`

	// OgenWebhookSecret authenticates Ogen's inbound "new tenant registered"
	// webhook (CON-229): POST /api/webhooks/tenant-registered is public (Ogen has
	// no operator session), so the HMAC-SHA256 signature is the only gate. The
	// handler FAILS CLOSED: empty ⇒ every request is rejected with 503 (the public
	// endpoint is never left open to unsigned requests); a bad signature is 401.
	// Must be set to enable the feature and must equal Ogen's HARBOR_WEBHOOK_SECRET.
	OgenWebhookSecret string `envconfig:"OGEN_WEBHOOK_SECRET" default:""`

	// PnLInboxAddress is the Resend Inbound address operators forward vendor
	// receipts to (CON-412/420), e.g. receipts@inbound.getogen.com. It lives on
	// Ogen's Resend account; Harbor only shows it on the Profit & loss page so
	// operators know where to forward. Empty hides it.
	PnLInboxAddress string `envconfig:"PNL_INBOX_ADDRESS" default:""`

	// PnLJobs runs the finance background jobs (receipt ingest, AI usage,
	// revenue sync, rejected-receipt purge). Each takes a Postgres advisory lock,
	// so it is safe on every replica; turn it off only to keep a replica idle.
	PnLJobs bool `envconfig:"PNL_JOBS" default:"true"`

	// LifecycleJobs records the daily tenant lifecycle snapshots behind the
	// Lifecycle tab's movement feed and health history. Advisory-locked
	// like the finance jobs.
	LifecycleJobs bool `envconfig:"LIFECYCLE_JOBS" default:"true"`

	// CORS allowlist for a decoupled UI origin. Empty (the default) disables
	// the CORS middleware entirely — the production build serves the UI from
	// the same origin as the API (single binary, embedded export), and
	// `next dev` proxies /api to this server, so both are same-origin from the
	// browser's view and no CORS is needed. Set this only if the UI is ever
	// hosted on a separate origin. Must never be "*" while credentials are sent.
	CORSAllowedOrigins string `envconfig:"CORS_ALLOWED_ORIGINS" default:""`

	// ── Google OAuth login ──────────────────────────────────────────────────
	// GoogleClientID / GoogleClientSecret come from the "Web application" OAuth
	// client in Google Cloud Console. The client id is also surfaced to the UI
	// (public) via GET /api/auth/config; the secret stays server-side and is
	// used to exchange the popup authorization code for tokens. When either is
	// empty, Google login is disabled and POST /api/auth/google returns 503.
	GoogleClientID     string `envconfig:"GOOGLE_CLIENT_ID"     default:""`
	GoogleClientSecret string `envconfig:"GOOGLE_CLIENT_SECRET" default:""`

	// AuthAllowedEmails is the login allowlist: only these Google accounts may
	// sign in (matched case-insensitively). Comma-separated; overridable via
	// env. The default seeds the first operator.
	AuthAllowedEmails string `envconfig:"AUTH_ALLOWED_EMAILS" default:""`

	// SessionCookieName is the name of the HttpOnly session cookie.
	SessionCookieName string `envconfig:"SESSION_COOKIE_NAME" default:"harbor_session"`
}

// Load reads the configuration from the process environment.
func Load() (*Config, error) {
	var cfg Config
	if err := envconfig.Process("", &cfg); err != nil {
		return nil, err
	}
	return &cfg, nil
}
