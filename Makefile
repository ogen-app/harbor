.PHONY: all build ui ui-install ui-dev run dev-api test test-remote tidy proto docker clean

# The repo pins Go 1.26.1 (see go.mod); select it explicitly so a different
# default `go` on PATH still builds with the right toolchain.
export GOTOOLCHAIN := go1.26.1

UI_DIR   := ui
DIST_DIR := src/ui/dist

# ── Single binary ─────────────────────────────────────────────────────────────
# `make all` produces a self-contained server with the UI embedded.
all: ui build

# build compiles the server, embedding whatever currently lives in $(DIST_DIR)
# (a placeholder until `make ui` has run).
build:
	go build -o server ./cmd/server

# ── UI ────────────────────────────────────────────────────────────────────────
# Build the Next.js static export and stage it as the Go embed source.
ui: ui-install
	cd $(UI_DIR) && NEXT_OUTPUT=export npm run build
	rm -rf $(DIST_DIR)
	cp -r $(UI_DIR)/out $(DIST_DIR)

ui-install:
	@[ -d $(UI_DIR)/node_modules ] || (cd $(UI_DIR) && npm install)

# ── Dev ───────────────────────────────────────────────────────────────────────
# Two processes: `make dev-api` (Go, live-reloaded) and `make ui-dev` (Next dev
# server). Next proxies /api to the Go server, so the browser sees one origin.
run: dev-api

# Load .env (if present) so the live-reloaded server sees GOOGLE_CLIENT_ID and
# the other keys; air's child process inherits these exported vars. `set -a`
# auto-exports everything sourced. Dev only — prod/docker-compose set env
# explicitly and never rely on this, and a missing .env is a no-op.
dev-api:
	set -a; [ -f .env ] && . ./.env; set +a; \
	go run github.com/air-verse/air@latest

ui-dev: ui-install
	cd $(UI_DIR) && npm run dev

# ── Checks ────────────────────────────────────────────────────────────────────
test:
	go test ./cmd/... ./src/...

# Runs `make test` on another machine over SSH (REMOTE_HOST, default mac2).
test-remote:
	@scripts/test-remote.sh

tidy:
	go mod tidy

# ── Protobuf / gRPC ───────────────────────────────────────────────────────────
# tenants.v1 + secrets.v1 + platforms.v1 + plans.v1 + email.v1 + announcements.v1
# live in the shared buf.build/ogen-app/proto module (CON-220). Generate the
# client stubs from a pinned version; bump PROTO_VERSION to adopt a new contract,
# then `make proto` and commit gen/. plans.v1 (PlanAdminService, CON-294) landed
# in v1.4.0; v1.5.0 added tier-version retire/delete + assignment listing
# (CON-297); email.v1 (EmailAdminService, CON-298 — the per-tenant Emails tab,
# CON-192) landed in v1.7.0; announcements.v1 (AnnouncementAdminService, CON-230 —
# the tenant announcements screens, CON-300) lands in v1.8.0; email.v1's
# NotifyOperatorsTenantRegistered (CON-229 admin registration email) lands in
# v1.9.0; modelconfig.v1 (ModelConfigAdminService, CON-308 — the Model
# assignment screens, CON-309) lands in v1.10.0; its vision_input/audio_input +
# FlowSlot.vendors (the vision and transcribe slot pickers, CON-310) in v1.11.0; billing.v1
# (BillingAdminService, CON-326 — the Billing screens, CON-327) plus
# tenants.v1 Tenant.billing_status land in v1.17.0 (v1.12–v1.16 only add
# jobs.v1/jobrpc.v1, which Harbor doesn't generate); tenantinvites.v1
# (TenantInviteAdminService, CON-333 — the Invites / Signup mode screens,
# CON-334) plus billing.v1 SetComplimentary land in v1.18.0; receipts.v1
# (ReceiptService.ProcessReceipt) plus billing.v1 ListPayments (CON-415, for
# the Profit & loss page, CON-420) land in v1.23.0; vendorcost.v1
# (VendorCostService, CON-435 — the AI credits tab) in v1.24.0; platforms.v1
# Platform.post_type_canvases (the canvas editor, CON-355) in v1.26.0; billing.v1
# for Polar (product mapping, InvalidateSubscriptions with a scope, the pending
# change, payment FX and optional USD amounts) in v1.27.0; platforms.v1
# Platform.capabilities and Platform.audience (Telegram's connect method and
# the group allowlist) in v1.28.0; feedback.v1 (FeedbackAdminService, the
# beta feedback inbox, CON-601) in v1.29.0; email.v1 MarketingAdminService
# (the Audience page: contacts, topics, lists, segments and import) in v1.31.0;
# its broadcasts, images, saved blocks, releases and the Sent log (CON-663 —
# the Broadcasts and Sent log pages, CON-664) in v1.34.0.
# To try an
# untagged contract, generate from a local checkout:
# `make proto PROTO_SRC=../proto/proto`.
PROTO_MODULE  := buf.build/ogen-app/proto
PROTO_VERSION := v1.34.0
PROTO_SRC     ?= $(PROTO_MODULE):$(PROTO_VERSION)
PROTO_FILES   := tenants/v1/tenants.proto secrets/v1/secrets.proto \
	platforms/v1/platforms.proto plans/v1/plans.proto email/v1/email.proto \
	announcements/v1/announcements.proto modelconfig/v1/modelconfig.proto \
	billing/v1/billing.proto tenantinvites/v1/tenant_invites.proto \
	receipts/v1/receipts.proto vendorcost/v1/vendorcost.proto \
	feedback/v1/feedback.proto email/v1/marketing.proto \
	email/v1/journeys.proto
# A local directory input wants --path relative to the working directory, so
# prefix each file with it; a buf.build module takes them module-relative.
PROTO_PREFIX  := $(if $(findstring buf.build/,$(PROTO_SRC)),,$(PROTO_SRC)/)

proto:
	buf generate $(PROTO_SRC) $(addprefix --path $(PROTO_PREFIX),$(PROTO_FILES))

# ── Docker ────────────────────────────────────────────────────────────────────
docker:
	docker build -t harbor .

# ── Cleanup ───────────────────────────────────────────────────────────────────
clean:
	rm -f server
	rm -rf tmp $(UI_DIR)/out $(UI_DIR)/.next
