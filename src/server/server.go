// Package server wires the Fiber app: middleware, API handlers, and the
// embedded UI. Mirrors the ../ogen server convention.
package server

import (
	"context"
	"io/fs"
	"strings"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/cors"
	"github.com/gofiber/fiber/v2/middleware/recover"
	"github.com/gofiber/fiber/v2/middleware/requestid"
	"github.com/uptrace/bun"

	"github.com/ogen-app/harbor/src/auth"
	"github.com/ogen-app/harbor/src/config"
	"github.com/ogen-app/harbor/src/finance"
	"github.com/ogen-app/harbor/src/handlers"
	"github.com/ogen-app/harbor/src/linearsync"
	"github.com/ogen-app/harbor/src/logging"
	"github.com/ogen-app/harbor/src/repository/analytics"
	"github.com/ogen-app/harbor/src/repository/harbor"
	"github.com/ogen-app/harbor/src/repository/ogen"
	"github.com/ogen-app/harbor/src/repository/ogenannouncements"
	"github.com/ogen-app/harbor/src/repository/ogenbilling"
	"github.com/ogen-app/harbor/src/repository/ogenemail"
	"github.com/ogen-app/harbor/src/repository/ogenfeedback"
	"github.com/ogen-app/harbor/src/repository/ogeninvites"
	"github.com/ogen-app/harbor/src/repository/ogenmarketing"
	"github.com/ogen-app/harbor/src/repository/ogenmodelconfig"
	"github.com/ogen-app/harbor/src/repository/ogenplans"
	"github.com/ogen-app/harbor/src/repository/ogenplatforms"
	"github.com/ogen-app/harbor/src/repository/ogensecrets"
	"github.com/ogen-app/harbor/src/repository/ogentenants"
	"github.com/ogen-app/harbor/src/stats/lifecycle"
)

// New builds the Fiber application. uiFS is the embedded Next.js static export
// (see src/ui); it is served for every route not claimed by an API handler, so
// Harbor runs as a single binary. ogenDB and analyticsDB are pools to Ogen's
// (external) control-plane and analytics databases — either may be nil when
// Ogen is unreachable; they are held for forthcoming Ogen-backed handlers.
func New(_ context.Context, db, ogenDB, analyticsDB *bun.DB, secretsClient *ogensecrets.Client, tenantsAdminClient *ogentenants.Client, platformsAdminClient *ogenplatforms.Client, plansAdminClient *ogenplans.Client, emailClient *ogenemail.Client, announcementsClient *ogenannouncements.Client, modelConfigClient *ogenmodelconfig.Client, billingClient *ogenbilling.Client, invitesClient *ogeninvites.Client, feedbackClient *ogenfeedback.Client, marketingClient *ogenmarketing.Client, linearSvc *linearsync.Service, financeSvc *finance.Service, lifecycleSvc *lifecycle.Service, cfg *config.Config, uiFS fs.FS) (*fiber.App, error) {
	app := fiber.New(fiber.Config{
		ErrorHandler: defaultErrorHandler,
		// The Audience CSV import uploads files of up to 10 MB;
		// the default 4 MB would refuse them before the handler sees them.
		BodyLimit: 12 << 20,
	})

	app.Use(recover.New())
	// Per-request correlation id: honours an inbound X-Request-ID, otherwise
	// generates one, echoes it on the response, and stores it under
	// logging.RequestIDKey so the slog ContextHandler attaches it to every line
	// logged with c.Context().
	app.Use(requestid.New(requestid.Config{ContextKey: logging.RequestIDKey}))
	app.Use(accessLog())

	// CORS only when the UI is hosted on a separate origin (see config). The
	// default single-binary / next-dev-proxy setups are same-origin.
	if cfg.CORSAllowedOrigins != "" {
		app.Use(cors.New(cors.Config{
			AllowOrigins:     cfg.CORSAllowedOrigins,
			AllowCredentials: true,
			AllowMethods:     "GET,POST,PUT,PATCH,DELETE,OPTIONS",
			AllowHeaders:     "Content-Type",
		}))
	}

	// ── Repositories (split by origin database) ───────────────────────────
	// Harbor's own pool.
	userRepo := harbor.NewUserRepository(db)
	sessionRepo := harbor.NewSessionRepository(db)
	healthRepo := harbor.NewHealthRepository(db)
	feedbackTemplateRepo := harbor.NewFeedbackTemplateRepository(db)
	// External Ogen control-plane + analytics pools (may be nil until reachable;
	// the repositories report that as an unavailable state).
	tenantRepo := ogen.NewTenantRepository(ogenDB)
	emailTemplateRepo := ogen.NewEmailTemplateRepository(ogenDB)
	spendRepo := analytics.NewSpendRepository(analyticsDB)
	activityRepo := analytics.NewActivityRepository(analyticsDB)

	requireAuth := handlers.RequireAuth(sessionRepo, cfg.SessionCookieName)

	// A genuinely nil interface when credentials are absent (see GoogleVerifier)
	// so the login endpoint reports "not configured" rather than panicking.
	var verifier handlers.GoogleVerifier
	if v := auth.NewVerifier(cfg.GoogleClientID, cfg.GoogleClientSecret); v != nil {
		verifier = v
	}

	// ── API routes ────────────────────────────────────────────────────────
	handlers.NewHealthHandler(healthRepo).Register(app)
	// CON-229: Ogen's inbound "new tenant registered" webhook. Public (no operator
	// session) — authenticity is the shared HMAC signature; it resolves the
	// operator recipient set and asks Ogen to send the notification. A genuinely
	// nil notifier when the email client is unconfigured, so the handler reports
	// "unavailable" (503, Ogen retries) rather than dialling a nil client.
	var notifier handlers.OperatorNotifier
	if emailClient != nil {
		notifier = emailClient
	}
	// CON-420: the same webhook carries receipt.received for the finance ledger.
	var receiptEvents handlers.ReceiptEvents
	if financeSvc != nil {
		receiptEvents = financeSvc
	}
	handlers.NewWebhooksHandler(notifier, receiptEvents, userRepo, strings.Split(cfg.AuthAllowedEmails, ","), cfg.OgenWebhookSecret).Register(app)
	handlers.NewAuthHandler(
		userRepo, sessionRepo, verifier,
		strings.Split(cfg.AuthAllowedEmails, ","),
		cfg.GoogleClientID, cfg.SessionCookieName,
	).Register(app, requireAuth)
	handlers.NewStatusHandler(ogenDB, analyticsDB).Register(app, requireAuth)
	// Before the tenants handler, whose /api/tenants/:id would claim /lifecycle.
	handlers.NewLifecycleHandler(lifecycleSvc).Register(app, requireAuth)
	handlers.NewTenantsHandler(tenantRepo, spendRepo, activityRepo, tenantsAdminClient, financeSvc).Register(app, requireAuth)
	handlers.NewAnalyticsHandler(spendRepo).Register(app, requireAuth)
	handlers.NewEmailTemplatesHandler(emailTemplateRepo).Register(app, requireAuth)
	handlers.NewSecretsHandler(secretsClient).Register(app, requireAuth)
	handlers.NewTiersGroupsHandler(tenantsAdminClient).Register(app, requireAuth)
	handlers.NewPlatformsHandler(platformsAdminClient, tenantsAdminClient).Register(app, requireAuth)
	handlers.NewTierEntitlementsHandler(plansAdminClient, tenantsAdminClient).Register(app, requireAuth)
	handlers.NewEmailsHandler(emailClient).Register(app, requireAuth)
	handlers.NewAnnouncementsHandler(announcementsClient).Register(app, requireAuth)
	handlers.NewModelConfigHandler(modelConfigClient, tenantsAdminClient).Register(app, requireAuth)
	handlers.NewBillingHandler(billingClient, cfg.OgenAppBaseURL).Register(app, requireAuth)
	handlers.NewInvitesHandler(invitesClient, handlers.NewOperatorLookup(userRepo)).Register(app, requireAuth)
	handlers.NewFeedbackHandler(feedbackClient, handlers.NewOperatorIdentity(userRepo), userRepo, feedbackTemplateRepo, handlers.FeedbackLinks{
		OgenAppURL: cfg.OgenAppBaseURL, SentryOrgURL: cfg.SentryOrgURL,
	}).Register(app, requireAuth)
	handlers.NewMarketingAudienceHandler(marketingClient, handlers.NewOperatorLookup(userRepo)).Register(app, requireAuth)
	handlers.NewMarketingBroadcastsHandler(marketingClient, handlers.NewOperatorLookup(userRepo)).Register(app, requireAuth)
	handlers.NewMarketingJourneysHandler(marketingClient, handlers.NewOperatorLookup(userRepo)).Register(app, requireAuth)
	if linearSvc != nil {
		handlers.NewLinearHandler(linearSvc, handlers.NewOperatorIdentity(userRepo)).Register(app, requireAuth)
		// Public: Linear has no operator session; the signature is the gate.
		handlers.NewLinearWebhookHandler(linearSvc, cfg.LinearWebhookSecret).Register(app)
	}
	// CON-420: the Profit & loss page over Harbor's own finance ledger.
	if financeSvc != nil {
		handlers.NewPnLHandler(financeSvc, tenantRepo, handlers.NewOperatorLookup(userRepo), billingClient).Register(app, requireAuth)
	}

	// ── Embedded UI ───────────────────────────────────────────────────────
	// Registered last: a catch-all that serves the static export for any route
	// an API handler did not claim (and 404s unknown /api/* as JSON).
	registerUI(app, uiFS)

	return app, nil
}
