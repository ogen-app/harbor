package handlers

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"

	"github.com/ogen-app/harbor/src/integration/linear"
	"github.com/ogen-app/harbor/src/logging"
)

// LinearEvents handles a verified Linear webhook delivery;
// *linearsync.Service implements it.
type LinearEvents interface {
	Webhook(ctx context.Context, w linear.Webhook) error
}

// LinearWebhookHandler receives Linear's webhook. The route is public: the
// Linear-Signature HMAC and a fresh webhookTimestamp are its only gate.
type LinearWebhookHandler struct {
	events LinearEvents
	secret string
	now    func() time.Time
}

func NewLinearWebhookHandler(events LinearEvents, secret string) *LinearWebhookHandler {
	return &LinearWebhookHandler{events: events, secret: strings.TrimSpace(secret), now: time.Now}
}

func (h *LinearWebhookHandler) Register(app *fiber.App) {
	app.Post("/api/webhooks/linear", h.Handle)
}

// Linear waits 5 s for an answer before it counts the delivery as failed.
const linearWebhookBudget = 4500 * time.Millisecond

// Handle verifies the delivery and applies it. It fails closed: 503 without a
// secret, 401 for a bad signature or a stale timestamp. A failure to apply
// returns 500 so Linear retries (after 1 min, 1 h and 6 h); the reconcile job
// catches anything still missed.
func (h *LinearWebhookHandler) Handle(c *fiber.Ctx) error {
	if h.secret == "" {
		slog.ErrorContext(c.Context(), "linear webhook: LINEAR_WEBHOOK_SECRET not configured; rejecting", logging.AttrComponent, "linear")
		return fiber.NewError(fiber.StatusServiceUnavailable, "webhook authentication unavailable")
	}
	w, err := linear.ParseWebhook(h.secret, c.Body(), c.Get("Linear-Signature"), h.now())
	switch {
	case errors.Is(err, linear.ErrBadSignature), errors.Is(err, linear.ErrStale):
		slog.WarnContext(c.Context(), "linear webhook: rejected", logging.AttrComponent, "linear", logging.AttrError, err)
		return fiber.NewError(fiber.StatusUnauthorized, "invalid signature")
	case err != nil:
		return fiber.NewError(fiber.StatusBadRequest, "invalid body")
	}
	if h.events == nil {
		return fiber.NewError(fiber.StatusServiceUnavailable, "linear integration unavailable")
	}
	ctx, cancel := context.WithTimeout(c.Context(), linearWebhookBudget)
	defer cancel()
	if err := h.events.Webhook(ctx, w); err != nil {
		slog.WarnContext(c.Context(), "linear webhook: not applied; Linear will retry", logging.AttrComponent, "linear",
			"type", w.Type, "action", w.Action, "id", w.Data.ID, logging.AttrError, err)
		return fiber.NewError(fiber.StatusInternalServerError, "not applied")
	}
	return c.SendStatus(fiber.StatusOK)
}
