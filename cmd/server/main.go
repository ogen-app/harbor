// Command server is Harbor's entrypoint: it loads config, installs structured
// logging, opens Postgres and runs migrations, then serves the API together
// with the embedded Next.js UI on a single port.
//
// @title           Harbor API
// @version         1.0
// @description     Operating center API for the Ogen application.
// @host            localhost:9002
// @BasePath        /
package main

import (
	"context"
	"log"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/uptrace/bun"

	"github.com/ogen-app/harbor/src/config"
	"github.com/ogen-app/harbor/src/database"
	"github.com/ogen-app/harbor/src/finance"
	"github.com/ogen-app/harbor/src/handlers"
	"github.com/ogen-app/harbor/src/integration/linear"
	"github.com/ogen-app/harbor/src/jobs"
	"github.com/ogen-app/harbor/src/linearsync"
	"github.com/ogen-app/harbor/src/logging"
	"github.com/ogen-app/harbor/src/repository/analytics"
	financerepo "github.com/ogen-app/harbor/src/repository/finance"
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
	"github.com/ogen-app/harbor/src/repository/ogenreceipts"
	"github.com/ogen-app/harbor/src/repository/ogensecrets"
	"github.com/ogen-app/harbor/src/repository/ogentenants"
	"github.com/ogen-app/harbor/src/repository/ogenvendorcost"
	"github.com/ogen-app/harbor/src/server"
	"github.com/ogen-app/harbor/src/stats/lifecycle"
	"github.com/ogen-app/harbor/src/ui"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		// The logger needs cfg to build, so this one boot error necessarily
		// predates it — fail fast on the stdlib logger.
		log.Fatalf("load config: %v", err)
	}

	// Install the structured logger before anything else logs, so even early
	// boot errors are structured and any stray stdlib log.Print is bridged.
	logging.New(cfg)

	// Create Harbor's own database if a bare Postgres server has none yet
	// (docker-compose pre-seeds it via POSTGRES_DB, so this is usually a no-op).
	// Best effort: the New/Ping below is the authoritative gate, so a role that
	// can't reach the maintenance DB still boots when the target already exists.
	if err := database.EnsureDatabase(context.Background(), cfg.DSN); err != nil {
		slog.Warn("ensure database (continuing; will verify on connect)",
			logging.AttrComponent, "boot", logging.AttrError, err)
	}

	db, err := database.New(cfg.DSN, cfg.Debug)
	if err != nil {
		fatal("connect to database", err)
	}
	db.DB.SetMaxOpenConns(cfg.DBMaxOpenConns)
	db.DB.SetMaxIdleConns(cfg.DBMaxIdleConns)
	defer db.Close()

	if err := database.Migrate(context.Background(), db); err != nil {
		fatal("run migrations", err)
	}

	// External databases owned by ../ogen: the control-plane DB (read/write) and
	// the analytics TimescaleDB. Harbor connects but never migrates them. A
	// connect failure is non-fatal (fail-open) so Harbor still serves its own
	// UI/auth when Ogen is unreachable; the pool is nil until reachable.
	ogenDB := connectExternal("ogen", cfg.OgenDSN, cfg.Debug)
	if ogenDB != nil {
		defer ogenDB.Close()
	}
	analyticsDB := connectExternal("ogen-analytics", cfg.AnalyticsDSN, cfg.Debug)
	if analyticsDB != nil {
		defer analyticsDB.Close()
	}

	// gRPC client for Ogen's internal secrets surface. Enabled only when both
	// OGEN_GRPC_ADDR and OGEN_GRPC_TOKEN are set; otherwise the client is nil and
	// the Secrets tab renders "unavailable" (fail-open, never a boot error).
	// grpc.NewClient connects lazily, so this never blocks on Ogen being up.
	secretsClient, err := ogensecrets.New(cfg.OgenGRPCAddr, cfg.OgenGRPCToken)
	if err != nil {
		fatal("init ogen secrets client", err)
	}
	switch {
	case secretsClient != nil:
		defer secretsClient.Close()
		slog.Info("ogen secrets client configured", logging.AttrComponent, "boot", "addr", cfg.OgenGRPCAddr)
	case cfg.OgenGRPCAddr != "" && cfg.OgenGRPCToken == "":
		slog.Warn("ogen secrets client disabled: OGEN_GRPC_ADDR set but OGEN_GRPC_TOKEN empty",
			logging.AttrComponent, "boot")
	case cfg.OgenGRPCAddr == "" && cfg.OgenGRPCToken != "":
		slog.Warn("ogen secrets client disabled: OGEN_GRPC_TOKEN set but OGEN_GRPC_ADDR empty",
			logging.AttrComponent, "boot")
	default:
		slog.Info("ogen secrets client disabled (OGEN_GRPC_ADDR/OGEN_GRPC_TOKEN unset)", logging.AttrComponent, "boot")
	}

	// gRPC client for Ogen's internal tenant-admin surface (tiers/groups catalog).
	// Shares OGEN_GRPC_ADDR/OGEN_GRPC_TOKEN with the secrets client — Ogen exposes
	// both services on the same bearer-gated listener — so it's enabled/disabled
	// on the same condition and likewise never blocks boot.
	tenantsAdminClient, err := ogentenants.New(cfg.OgenGRPCAddr, cfg.OgenGRPCToken)
	if err != nil {
		fatal("init ogen tenant-admin client", err)
	}
	if tenantsAdminClient != nil {
		defer tenantsAdminClient.Close()
		slog.Info("ogen tenant-admin client configured", logging.AttrComponent, "boot", "addr", cfg.OgenGRPCAddr)
	}

	// gRPC client for Ogen's internal platform-admin surface (social-platform
	// catalog + media limits). Shares OGEN_GRPC_ADDR/OGEN_GRPC_TOKEN with the
	// other Ogen clients — all on the same bearer-gated listener — so it's
	// enabled/disabled on the same condition and likewise never blocks boot.
	platformsAdminClient, err := ogenplatforms.New(cfg.OgenGRPCAddr, cfg.OgenGRPCToken)
	if err != nil {
		fatal("init ogen platform-admin client", err)
	}
	if platformsAdminClient != nil {
		defer platformsAdminClient.Close()
		slog.Info("ogen platform-admin client configured", logging.AttrComponent, "boot", "addr", cfg.OgenGRPCAddr)
	}

	// gRPC client for Ogen's internal plan-admin surface (versioned tier
	// entitlements — CON-243/294). Shares OGEN_GRPC_ADDR/OGEN_GRPC_TOKEN with the
	// other Ogen clients — all on the same bearer-gated listener — so it's
	// enabled/disabled on the same condition and likewise never blocks boot.
	plansAdminClient, err := ogenplans.New(cfg.OgenGRPCAddr, cfg.OgenGRPCToken)
	if err != nil {
		fatal("init ogen plan-admin client", err)
	}
	if plansAdminClient != nil {
		defer plansAdminClient.Close()
		slog.Info("ogen plan-admin client configured", logging.AttrComponent, "boot", "addr", cfg.OgenGRPCAddr)
	}

	// gRPC client for Ogen's internal email-admin surface (per-tenant email
	// history + per-email body/timeline — CON-298, the Emails tab CON-192). Shares
	// OGEN_GRPC_ADDR/OGEN_GRPC_TOKEN with the other Ogen clients — all on the same
	// bearer-gated listener — so it's enabled/disabled on the same condition and
	// likewise never blocks boot.
	emailClient, err := ogenemail.New(cfg.OgenGRPCAddr, cfg.OgenGRPCToken)
	if err != nil {
		fatal("init ogen email-admin client", err)
	}
	if emailClient != nil {
		defer emailClient.Close()
		slog.Info("ogen email-admin client configured", logging.AttrComponent, "boot", "addr", cfg.OgenGRPCAddr)
	}

	// AnnouncementAdminService (author/target/schedule/measure tenant
	// announcements — CON-230, the Announcements page CON-300). Shares
	// OGEN_GRPC_ADDR/OGEN_GRPC_TOKEN with the other Ogen clients — all on the same
	// bearer-gated listener — so it's enabled/disabled on the same condition and
	// likewise never blocks boot.
	announcementsClient, err := ogenannouncements.New(cfg.OgenGRPCAddr, cfg.OgenGRPCToken)
	if err != nil {
		fatal("init ogen announcement-admin client", err)
	}
	if announcementsClient != nil {
		defer announcementsClient.Close()
		slog.Info("ogen announcement-admin client configured", logging.AttrComponent, "boot", "addr", cfg.OgenGRPCAddr)
	}

	// ModelConfigAdminService (assign a model per tier/flow/slot + read the
	// code-owned model catalog with pricing — CON-308, the Model assignment page
	// CON-309). Shares OGEN_GRPC_ADDR/OGEN_GRPC_TOKEN with the other Ogen clients —
	// all on the same bearer-gated listener — so it's enabled/disabled on the same
	// condition and likewise never blocks boot.
	modelConfigClient, err := ogenmodelconfig.New(cfg.OgenGRPCAddr, cfg.OgenGRPCToken)
	if err != nil {
		fatal("init ogen model-config client", err)
	}
	if modelConfigClient != nil {
		defer modelConfigClient.Close()
		slog.Info("ogen model-config client configured", logging.AttrComponent, "boot", "addr", cfg.OgenGRPCAddr)
	}

	// BillingAdminService (billing oversight: attention list, tenant billing,
	// comp/exempt, free-month tier, sandbox→live cutover — CON-326, the Billing
	// screens CON-327). Shares OGEN_GRPC_ADDR/OGEN_GRPC_TOKEN with the other Ogen
	// clients — all on the same bearer-gated listener — so it's enabled/disabled
	// on the same condition and likewise never blocks boot.
	billingClient, err := ogenbilling.New(cfg.OgenGRPCAddr, cfg.OgenGRPCToken)
	if err != nil {
		fatal("init ogen billing-admin client", err)
	}
	if billingClient != nil {
		defer billingClient.Close()
		slog.Info("ogen billing-admin client configured", logging.AttrComponent, "boot", "addr", cfg.OgenGRPCAddr)
	}

	// TenantInviteAdminService (complimentary tester invites + the signup mode —
	// CON-333, the Invites / Signup mode screens CON-334). Same shared
	// OGEN_GRPC_ADDR/OGEN_GRPC_TOKEN and never-block-boot contract.
	invitesClient, err := ogeninvites.New(cfg.OgenGRPCAddr, cfg.OgenGRPCToken)
	if err != nil {
		fatal("init ogen tenant-invite-admin client", err)
	}
	if invitesClient != nil {
		defer invitesClient.Close()
		slog.Info("ogen tenant-invite-admin client configured", logging.AttrComponent, "boot", "addr", cfg.OgenGRPCAddr)
	}

	// FeedbackAdminService (the beta feedback inbox: triage, replies, Insights
	// and settings). Same shared OGEN_GRPC_ADDR/OGEN_GRPC_TOKEN and
	// never-block-boot contract.
	feedbackClient, err := ogenfeedback.New(cfg.OgenGRPCAddr, cfg.OgenGRPCToken)
	if err != nil {
		fatal("init ogen feedback-admin client", err)
	}
	if feedbackClient != nil {
		defer feedbackClient.Close()
		slog.Info("ogen feedback-admin client configured", logging.AttrComponent, "boot", "addr", cfg.OgenGRPCAddr)
	}

	// MarketingAdminService (the Audience page: contacts, topics, suppressions,
	// lists, segments and CSV import — CON-660/662). Same shared
	// OGEN_GRPC_ADDR/OGEN_GRPC_TOKEN and never-block-boot contract.
	marketingClient, err := ogenmarketing.New(cfg.OgenGRPCAddr, cfg.OgenGRPCToken)
	if err != nil {
		fatal("init ogen marketing-admin client", err)
	}
	if marketingClient != nil {
		defer marketingClient.Close()
		slog.Info("ogen marketing-admin client configured", logging.AttrComponent, "boot", "addr", cfg.OgenGRPCAddr)
	}

	// ReceiptService (ProcessReceipt — CON-415, the receipt ingest of the Profit &
	// loss page CON-420). Same shared OGEN_GRPC_ADDR/OGEN_GRPC_TOKEN and
	// never-block-boot contract; unconfigured, received receipts wait as pending.
	receiptsClient, err := ogenreceipts.New(cfg.OgenGRPCAddr, cfg.OgenGRPCToken)
	if err != nil {
		fatal("init ogen receipt client", err)
	}
	if receiptsClient != nil {
		defer receiptsClient.Close()
		slog.Info("ogen receipt client configured", logging.AttrComponent, "boot", "addr", cfg.OgenGRPCAddr)
	}

	// The finance ledger behind /pnl (CON-420) lives in Harbor's own database.
	// It reads AI usage from the analytics pool, payments from billing.v1 and
	// receipts through ProcessReceipt; each source fails open on its own.
	financeSvc := finance.New(
		financerepo.New(db),
		receiptsClient,
		billingClient,
		analytics.NewSpendRepository(analyticsDB),
		handlers.OperatorDirectory{AllowedEmails: strings.Split(cfg.AuthAllowedEmails, ","), Users: harbor.NewUserRepository(db)},
		finance.DriverSources{Ogen: ogen.NewAllocationDrivers(ogenDB), Analytics: analyticsDB},
		cfg.PnLInboxAddress,
	)

	// VendorCostService (CON-435, the AI credits tab): what Anthropic charged,
	// read with the Admin key that stays in Ogen. Unconfigured, charges are
	// entered by hand.
	vendorCostClient, err := ogenvendorcost.New(cfg.OgenGRPCAddr, cfg.OgenGRPCToken)
	if err != nil {
		fatal("init ogen vendor cost client", err)
	}
	if vendorCostClient != nil {
		defer vendorCostClient.Close()
		financeSvc.SetVendorCosts(vendorCostClient)
		slog.Info("ogen vendor cost client configured", logging.AttrComponent, "boot", "addr", cfg.OgenGRPCAddr)
	}

	// The Linear integration of the feedback inbox: issues created and linked
	// from Harbor, followed by webhook and a reconcile job. Without
	// credentials the client is nil and Linear reports itself disconnected.
	linearClient := linear.New(linear.Config{ClientID: cfg.LinearClientID, ClientSecret: cfg.LinearClientSecret})
	if linearClient != nil {
		slog.Info("linear client configured", logging.AttrComponent, "boot")
	}
	linearSvc := linearsync.New(linearClient, feedbackClient, harbor.NewLinearRepository(db), cfg.HarborPublicURL)

	// The Lifecycle tab on /tenants: tenants placed by stage from the
	// Ogen and analytics DBs, with daily snapshots in Harbor's own database.
	lifecycleSvc := lifecycle.NewService(
		ogen.NewLifecycleRepository(ogenDB),
		analytics.NewUsageSpanRepository(analyticsDB),
		ogen.NewTenantRepository(ogenDB),
		tenantsAdminClient,
		invitesClient,
		harbor.NewLifecycleRepository(db),
	)

	// Each job runs under a Postgres advisory lock, so several replicas never
	// run the same job at once.
	var bgJobs []jobs.Job
	if cfg.PnLJobs {
		bgJobs = append(bgJobs,
			jobs.Job{Name: "pnl.receipts", Interval: 10 * time.Second, Run: financeSvc.ProcessDueEmails},
			jobs.Job{Name: "pnl.ai_usage", Interval: 10 * time.Minute, Run: financeSvc.MaterialiseAIUsage},
			jobs.Job{Name: "pnl.revenue", Interval: 15 * time.Minute, Run: financeSvc.SyncRevenue},
			jobs.Job{Name: "pnl.purge_rejected", Interval: time.Hour, Run: financeSvc.PurgeRejected},
			jobs.Job{Name: "pnl.allocations", Interval: time.Minute, Run: financeSvc.AllocateShared},
			jobs.Job{Name: "pnl.vendor_costs", Interval: 24 * time.Hour, Run: financeSvc.FetchVendorCharges},
		)
	}
	if cfg.LifecycleJobs {
		// Hourly, so the first tick of each UTC day records that day; later
		// ticks the same day overwrite it with fresher data.
		bgJobs = append(bgJobs, jobs.Job{Name: "lifecycle.snapshot", Interval: time.Hour, Run: lifecycleSvc.Snapshot})
	}
	if cfg.LinearJobs {
		// Catches what a missed webhook left behind; the first run is at boot.
		bgJobs = append(bgJobs, jobs.Job{Name: "linear.reconcile", Interval: 6 * time.Hour, Run: linearSvc.Reconcile})
	}
	if len(bgJobs) > 0 {
		jobs.NewRunner(db, bgJobs...).Start(context.Background())
		slog.Info("background jobs started", logging.AttrComponent, "boot", "jobs", len(bgJobs))
	}

	uiFS, err := ui.Dist()
	if err != nil {
		fatal("load embedded ui", err)
	}

	app, err := server.New(context.Background(), db, ogenDB, analyticsDB, secretsClient, tenantsAdminClient, platformsAdminClient, plansAdminClient, emailClient, announcementsClient, modelConfigClient, billingClient, invitesClient, feedbackClient, marketingClient, linearSvc, financeSvc, lifecycleSvc, cfg, uiFS)
	if err != nil {
		fatal("init server", err)
	}

	slog.Info("server listening", logging.AttrComponent, "boot", "addr", cfg.Addr)
	if err := app.Listen(cfg.Addr); err != nil {
		fatal("server exited", err)
	}
}

// connectExternal opens a read/write pool to an externally-owned Postgres
// (Ogen's control-plane or analytics DB). It never runs migrations. The pool is
// opened lazily so it persists and reconnects even if the database is down at
// boot — the status endpoint reports live reachability. An empty DSN returns
// nil; a probe failure is logged but non-fatal.
func connectExternal(name, dsn string, debug bool) *bun.DB {
	if dsn == "" {
		slog.Info("external database disabled (empty DSN)", logging.AttrComponent, "boot", "db", name)
		return nil
	}
	db, err := database.Open(dsn, debug)
	if err != nil {
		slog.Warn("external database open failed (continuing)",
			logging.AttrComponent, "boot", "db", name, logging.AttrError, err)
		return nil
	}
	// Probe once for a boot-time signal; the pool persists and reconnects on use.
	if err := db.PingContext(context.Background()); err != nil {
		slog.Warn("external database unreachable at boot (will retry on use)",
			logging.AttrComponent, "boot", "db", name, logging.AttrError, err)
	} else {
		slog.Info("connected to external database", logging.AttrComponent, "boot", "db", name)
	}
	return db
}

// fatal logs an unrecoverable boot error at ERROR level and exits non-zero.
// slog has no Fatal; this is its idiomatic replacement and, like log.Fatal, it
// intentionally skips deferred cleanup — acceptable for a boot failure.
func fatal(msg string, err error) {
	slog.Error(msg, logging.AttrComponent, "boot", logging.AttrError, err)
	os.Exit(1)
}
