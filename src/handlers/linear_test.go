package handlers

import (
	"context"
	"errors"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"

	"github.com/ogen-app/harbor/src/integration/linear"
	"github.com/ogen-app/harbor/src/linearsync"
	"github.com/ogen-app/harbor/src/repository/harbor"
)

type recordedEvents struct {
	got []linear.Webhook
	err error
}

func (r *recordedEvents) Webhook(_ context.Context, w linear.Webhook) error {
	r.got = append(r.got, w)
	return r.err
}

func postLinearWebhook(t *testing.T, app *fiber.App, body, sig string) int {
	t.Helper()
	req := httptest.NewRequest("POST", "/api/webhooks/linear", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if sig != "" {
		req.Header.Set("Linear-Signature", sig)
	}
	resp, err := app.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	return resp.StatusCode
}

func TestLinearWebhookChecks(t *testing.T) {
	now := time.Now()
	body := fmt.Sprintf(`{"action":"update","type":"Issue","data":{"id":"i1"},"webhookTimestamp":%d}`, now.UnixMilli())
	stale := fmt.Sprintf(`{"action":"update","type":"Issue","data":{"id":"i1"},"webhookTimestamp":%d}`, now.Add(-2*time.Minute).UnixMilli())

	events := &recordedEvents{}
	app := fiber.New()
	NewLinearWebhookHandler(events, "whsec").Register(app)

	if code := postLinearWebhook(t, app, body, linear.Sign("whsec", []byte(body))); code != fiber.StatusOK || len(events.got) != 1 || events.got[0].Data.ID != "i1" {
		t.Errorf("good delivery = %d, %+v", code, events.got)
	}
	if code := postLinearWebhook(t, app, body, linear.Sign("wrong", []byte(body))); code != fiber.StatusUnauthorized {
		t.Errorf("bad signature = %d", code)
	}
	if code := postLinearWebhook(t, app, body, ""); code != fiber.StatusUnauthorized {
		t.Errorf("no signature = %d", code)
	}
	if code := postLinearWebhook(t, app, stale, linear.Sign("whsec", []byte(stale))); code != fiber.StatusUnauthorized {
		t.Errorf("stale = %d", code)
	}
	events.err = errors.New("ogen down")
	if code := postLinearWebhook(t, app, body, linear.Sign("whsec", []byte(body))); code != fiber.StatusInternalServerError {
		t.Errorf("failed apply = %d, want 500 so Linear retries", code)
	}

	unset := fiber.New()
	NewLinearWebhookHandler(events, "").Register(unset)
	if code := postLinearWebhook(t, unset, body, linear.Sign("", []byte(body))); code != fiber.StatusServiceUnavailable {
		t.Errorf("no secret = %d, want 503", code)
	}
}

// settingsOnly is a LinearRepository with nothing linked.
type settingsOnly struct{ harbor.LinearRepository }

func (settingsOnly) Settings(context.Context) (harbor.LinearSettings, error) {
	return harbor.LinearSettings{Defaults: map[string]harbor.LinearDefaults{}}, nil
}

func TestLinearNotConnected(t *testing.T) {
	app := fiber.New()
	svc := linearsync.New(nil, nil, settingsOnly{}, "")
	NewLinearHandler(svc, func(*fiber.Ctx) (Operator, error) { return signedIn, nil }).Register(app, passAuth)
	fx := &feedbackFixture{app: app}

	if code, body := fx.do(t, "GET", "/api/linear/status", ""); code != fiber.StatusOK || body["configured"] != false || body["connected"] != false {
		t.Errorf("status = %d %v", code, body)
	}
	if code, body := fx.do(t, "GET", "/api/linear/teams", ""); code != fiber.StatusOK || body["connected"] != false {
		t.Errorf("teams = %d %v", code, body)
	}
	for _, tc := range []struct{ method, path, body string }{
		{"POST", "/api/linear/issues", `{"feedbackIds":["f1"],"title":"Crash","teamId":"t1"}`},
		{"POST", "/api/linear/links", `{"feedbackIds":["f1"],"issue":"CON-1"}`},
	} {
		if code, body := fx.do(t, tc.method, tc.path, tc.body); code != fiber.StatusConflict || body["error"] != "linear_not_connected" {
			t.Errorf("%s %s = %d %v", tc.method, tc.path, code, body)
		}
	}
	if code, _ := fx.do(t, "POST", "/api/linear/issues", `{"feedbackIds":["f1"],"title":"","teamId":"t1"}`); code != fiber.StatusUnprocessableEntity {
		t.Errorf("empty title = %d, want 422", code)
	}
	// Ogen isn't configured either: the card is a soft state, not a 503.
	if code, body := fx.do(t, "GET", "/api/linear/feedback/f1", ""); code != fiber.StatusOK || body["available"] != false || body["error"] == nil {
		t.Errorf("card = %d %v", code, body)
	}
}
