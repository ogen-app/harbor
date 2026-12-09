package handlers

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gofiber/fiber/v2"
	"google.golang.org/grpc"

	platformsv1 "github.com/ogen-app/harbor/gen/platforms/v1"
	tenantsv1 "github.com/ogen-app/harbor/gen/tenants/v1"
	"github.com/ogen-app/harbor/src/repository/ogenplatforms"
	"github.com/ogen-app/harbor/src/repository/ogentenants"
)

// A nil *ogenplatforms.Client models an unconfigured platform-admin service; its
// methods are nil-safe and return ErrUnavailable, which the List handler must
// translate into a soft state (200 + available:false + []) so the page renders
// gracefully rather than erroring.
func TestPlatforms_ListSoftUnavailable(t *testing.T) {
	app := fiber.New()
	NewPlatformsHandler(nil, nil).Register(app, passAuth)

	resp, err := app.Test(httptest.NewRequest("GET", "/api/platforms", nil))
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	if resp.StatusCode != fiber.StatusOK {
		t.Fatalf("status = %d, want 200 (soft unavailable)", resp.StatusCode)
	}
	body, _ := io.ReadAll(resp.Body)
	var got struct {
		Available bool  `json:"available"`
		Platforms []any `json:"platforms"`
	}
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatalf("decode: %v (body=%s)", err, body)
	}
	if got.Available {
		t.Errorf("available = true, want false when client is nil")
	}
	if got.Platforms == nil {
		t.Errorf("platforms = null, want [] so the UI can map over it")
	}
}

// GET /global-limits must degrade softly too (200 + available:false) when the
// client is unconfigured, so the panel renders gracefully.
func TestPlatforms_GlobalLimitsSoftUnavailable(t *testing.T) {
	app := fiber.New()
	NewPlatformsHandler(nil, nil).Register(app, passAuth)

	resp, err := app.Test(httptest.NewRequest("GET", "/api/platforms/global-limits", nil))
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	if resp.StatusCode != fiber.StatusOK {
		t.Fatalf("status = %d, want 200 (soft unavailable)", resp.StatusCode)
	}
	body, _ := io.ReadAll(resp.Body)
	var got struct {
		Available bool `json:"available"`
	}
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatalf("decode: %v (body=%s)", err, body)
	}
	if got.Available {
		t.Errorf("available = true, want false when client is nil")
	}
}

// A configured-but-unreachable client (valid addr+token, Ogen down) must also
// degrade softly: the reads map the gRPC Unavailable to 200 + available:false
// rather than a 500. This exercises the real client's lazy dial + the handler's
// isPlatformsUnavailable classification, not just the nil-client path.
func TestPlatforms_UnreachableIsSoftUnavailable(t *testing.T) {
	// Bind then immediately release a loopback port so nothing is listening on
	// it — a deterministic "Ogen is down" address.
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	addr := lis.Addr().String()
	_ = lis.Close()

	client, err := ogenplatforms.New(addr, "tok")
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })

	app := fiber.New()
	NewPlatformsHandler(client, nil).Register(app, passAuth)

	for _, path := range []string{"/api/platforms", "/api/platforms/global-limits"} {
		// Timeout must exceed the client's 10s RPC timeout in case the dial is
		// slow; a refused connection is normally fail-fast (sub-second).
		resp, err := app.Test(httptest.NewRequest("GET", path, nil), 15000)
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		if resp.StatusCode != fiber.StatusOK {
			t.Fatalf("%s: status = %d, want 200 (soft unavailable)", path, resp.StatusCode)
		}
		body, _ := io.ReadAll(resp.Body)
		var got struct {
			Available bool `json:"available"`
		}
		if err := json.Unmarshal(body, &got); err != nil {
			t.Fatalf("%s decode: %v (body=%s)", path, err, body)
		}
		if got.Available {
			t.Errorf("%s: available = true, want false when Ogen is unreachable", path)
		}
	}
}

// Writes against an unconfigured client are hard 503s (not soft states): the
// operator must know the change didn't land. Covers the create/enable/delete/
// global-limits write paths + the /:id vs /global-limits route ordering.
func TestPlatforms_WritesUnavailableAre503(t *testing.T) {
	app := fiber.New()
	NewPlatformsHandler(nil, nil).Register(app, passAuth)

	cases := []struct {
		method, path, body string
	}{
		{"POST", "/api/platforms", `{"name":"X","zernioId":"x"}`},
		{"PUT", "/api/platforms/px", `{"name":"X"}`},
		{"PUT", "/api/platforms/px/enabled", `{"enabled":true}`},
		{"DELETE", "/api/platforms/px", ""},
		{"PUT", "/api/platforms/global-limits", `{"maxThreadSegments":25}`},
	}
	for _, tc := range cases {
		var bodyReader io.Reader
		if tc.body != "" {
			bodyReader = strings.NewReader(tc.body)
		}
		req := httptest.NewRequest(tc.method, tc.path, bodyReader)
		if tc.body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		resp, err := app.Test(req)
		if err != nil {
			t.Fatalf("%s %s: %v", tc.method, tc.path, err)
		}
		if resp.StatusCode != fiber.StatusServiceUnavailable {
			t.Errorf("%s %s: status = %d, want 503", tc.method, tc.path, resp.StatusCode)
		}
	}
}

// fakePlatformsServer records the last update so a test can assert whether a
// write reached Ogen.
type fakePlatformsServer struct {
	platformsv1.UnimplementedPlatformAdminServiceServer
	lastUpdate *platformsv1.Platform
}

func (s *fakePlatformsServer) UpdatePlatform(_ context.Context, req *platformsv1.UpdatePlatformRequest) (*platformsv1.UpdatePlatformResponse, error) {
	s.lastUpdate = req.GetPlatform()
	return &platformsv1.UpdatePlatformResponse{Platform: req.GetPlatform()}, nil
}

// fakeGroupsServer serves a fixed group catalog.
type fakeGroupsServer struct {
	tenantsv1.UnimplementedTenantAdminServiceServer
	ids []string
}

func (s *fakeGroupsServer) ListGroups(context.Context, *tenantsv1.ListGroupsRequest) (*tenantsv1.ListGroupsResponse, error) {
	out := make([]*tenantsv1.Group, 0, len(s.ids))
	for _, id := range s.ids {
		out = append(out, &tenantsv1.Group{Id: id, Name: id})
	}
	return &tenantsv1.ListGroupsResponse{Groups: out}, nil
}

func serveGRPC(t *testing.T, register func(*grpc.Server)) string {
	t.Helper()
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	gs := grpc.NewServer()
	register(gs)
	go func() { _ = gs.Serve(lis) }()
	t.Cleanup(gs.Stop)
	return lis.Addr().String()
}

// newPlatformsApp wires the handler to a fake platform service and, when
// groups is non-nil, a fake tenant-admin service with that catalog (nil models
// an unconfigured tenant-admin service).
func newPlatformsApp(t *testing.T, groups []string) (*fiber.App, *fakePlatformsServer) {
	t.Helper()
	fp := &fakePlatformsServer{}
	pc, err := ogenplatforms.New(serveGRPC(t, func(s *grpc.Server) { platformsv1.RegisterPlatformAdminServiceServer(s, fp) }), "tok")
	if err != nil {
		t.Fatalf("platforms client: %v", err)
	}
	t.Cleanup(func() { _ = pc.Close() })

	var tc *ogentenants.Client
	if groups != nil {
		fg := &fakeGroupsServer{ids: groups}
		tc, err = ogentenants.New(serveGRPC(t, func(s *grpc.Server) { tenantsv1.RegisterTenantAdminServiceServer(s, fg) }), "tok")
		if err != nil {
			t.Fatalf("tenants client: %v", err)
		}
		t.Cleanup(func() { _ = tc.Close() })
	}

	app := fiber.New()
	NewPlatformsHandler(pc, tc).Register(app, passAuth)
	return app, fp
}

func putPlatform(t *testing.T, app *fiber.App, body string) (int, string) {
	t.Helper()
	req := httptest.NewRequest("PUT", "/api/platforms/ptg", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	resp, err := app.Test(req, 15000)
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(b)
}

// The handler refuses an unknown connect mode and group ids that aren't in the
// tenant group catalog (named in the 400). Valid writes, and writes that leave
// the sub-messages unset, pass through.
func TestPlatforms_UpdateValidatesCapabilitiesAndAudience(t *testing.T) {
	app, fp := newPlatformsApp(t, []string{"g-internal", "g-beta"})

	cases := []struct {
		name, body string
		wantStatus int
		wantInBody string
	}{
		{"unknown connect mode", `{"name":"Telegram","capabilities":{"connectMode":"magic"}}`, 400, `Unknown connect mode "magic"`},
		{"empty connect mode", `{"name":"Telegram","capabilities":{"connectMode":""}}`, 400, "Unknown connect mode"},
		{"unknown group ids", `{"name":"Telegram","audience":{"allowedGroupIds":["g-internal","g-gone","g-gone","g-old"]}}`, 400, "These groups no longer exist: g-gone, g-old."},
		{"valid", `{"name":"Telegram","capabilities":{"connectMode":"telegram_bot","liveEditSupported":true},"audience":{"allowedGroupIds":["g-internal"]}}`, 200, ""},
		{"every workspace", `{"name":"Telegram","audience":{"allowedGroupIds":[]}}`, 200, ""},
		{"sub-messages unset", `{"name":"Telegram","sortOrder":3}`, 200, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fp.lastUpdate = nil
			status, body := putPlatform(t, app, tc.body)
			if status != tc.wantStatus {
				t.Fatalf("status = %d, want %d (body=%s)", status, tc.wantStatus, body)
			}
			if tc.wantInBody != "" && !strings.Contains(body, tc.wantInBody) {
				t.Errorf("body = %s, want it to contain %q", body, tc.wantInBody)
			}
			if reached := fp.lastUpdate != nil; reached != (tc.wantStatus == 200) {
				t.Errorf("update reached Ogen = %v, want %v", reached, tc.wantStatus == 200)
			}
		})
	}

	// Unset sub-messages stay unset on the wire so Ogen keeps the stored values.
	putPlatform(t, app, `{"name":"Telegram","sortOrder":3}`)
	if fp.lastUpdate.GetCapabilities() != nil || fp.lastUpdate.GetAudience() != nil {
		t.Errorf("unset sub-messages were sent: capabilities=%+v audience=%+v", fp.lastUpdate.GetCapabilities(), fp.lastUpdate.GetAudience())
	}
}

// With the tenant-admin service down, a write naming groups is refused (the
// ids can't be checked), while one that leaves the audience unset or opens the
// platform to every workspace still saves.
func TestPlatforms_UpdateGroupsNeedTenantAdmin(t *testing.T) {
	app, fp := newPlatformsApp(t, nil)

	status, body := putPlatform(t, app, `{"name":"Telegram","audience":{"allowedGroupIds":["g-internal"]}}`)
	if status != fiber.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503 (body=%s)", status, body)
	}
	if fp.lastUpdate != nil {
		t.Errorf("update reached Ogen without a group check")
	}

	for _, b := range []string{`{"name":"Telegram"}`, `{"name":"Telegram","audience":{"allowedGroupIds":[]}}`} {
		if status, body := putPlatform(t, app, b); status != fiber.StatusOK {
			t.Errorf("%s: status = %d, want 200 (body=%s)", b, status, body)
		}
	}
}
