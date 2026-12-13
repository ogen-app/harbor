package handlers

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"net"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gofiber/fiber/v2"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"

	feedbackv1 "github.com/ogen-app/harbor/gen/feedback/v1"
	"github.com/ogen-app/harbor/src/models"
	"github.com/ogen-app/harbor/src/repository/harbor"
	"github.com/ogen-app/harbor/src/repository/ogenfeedback"
)

// fakeFeedback stands in for Ogen's FeedbackAdminService. It records the last
// request per RPC and fails every call with err when set.
type fakeFeedback struct {
	feedbackv1.UnimplementedFeedbackAdminServiceServer
	got map[string]proto.Message
	err error
}

func (f *fakeFeedback) record(rpc string, req proto.Message) error {
	f.got[rpc] = req
	return f.err
}

func fbSummary(id string) *feedbackv1.FeedbackSummary {
	return &feedbackv1.FeedbackSummary{Id: id, DisplayId: "FB-7", Status: "new"}
}

func (f *fakeFeedback) ListFeedback(_ context.Context, r *feedbackv1.ListFeedbackRequest) (*feedbackv1.ListFeedbackResponse, error) {
	return &feedbackv1.ListFeedbackResponse{Items: []*feedbackv1.FeedbackSummary{fbSummary("f1")}}, f.record("ListFeedback", r)
}

func (f *fakeFeedback) CountByStatus(_ context.Context, r *feedbackv1.CountByStatusRequest) (*feedbackv1.CountByStatusResponse, error) {
	return &feedbackv1.CountByStatusResponse{Counts: map[string]int32{"new": 4}, Total: 4}, f.record("CountByStatus", r)
}

func (f *fakeFeedback) GetFeedback(_ context.Context, r *feedbackv1.GetFeedbackRequest) (*feedbackv1.GetFeedbackResponse, error) {
	return &feedbackv1.GetFeedbackResponse{Feedback: &feedbackv1.Feedback{Summary: fbSummary("f1")}}, f.record("GetFeedback", r)
}

func (f *fakeFeedback) SetStatus(_ context.Context, r *feedbackv1.SetStatusRequest) (*feedbackv1.SetStatusResponse, error) {
	return &feedbackv1.SetStatusResponse{Skipped: []*feedbackv1.Skipped{{Id: "f9", Reason: "not_found"}}}, f.record("SetStatus", r)
}

func (f *fakeFeedback) MarkDuplicate(_ context.Context, r *feedbackv1.MarkDuplicateRequest) (*feedbackv1.MarkDuplicateResponse, error) {
	return &feedbackv1.MarkDuplicateResponse{Root: fbSummary(r.GetOriginalId())}, f.record("MarkDuplicate", r)
}

func (f *fakeFeedback) Assign(_ context.Context, r *feedbackv1.AssignRequest) (*feedbackv1.AssignResponse, error) {
	return &feedbackv1.AssignResponse{}, f.record("Assign", r)
}

func (f *fakeFeedback) SetTags(_ context.Context, r *feedbackv1.SetTagsRequest) (*feedbackv1.SetTagsResponse, error) {
	return &feedbackv1.SetTagsResponse{Feedback: fbSummary(r.GetId())}, f.record("SetTags", r)
}

func (f *fakeFeedback) AddMessage(_ context.Context, r *feedbackv1.AddMessageRequest) (*feedbackv1.AddMessageResponse, error) {
	return &feedbackv1.AddMessageResponse{Message: &feedbackv1.Message{Id: "m1"}, Feedback: fbSummary(r.GetFeedbackId())}, f.record("AddMessage", r)
}

func (f *fakeFeedback) EditMessage(_ context.Context, r *feedbackv1.EditMessageRequest) (*feedbackv1.EditMessageResponse, error) {
	return &feedbackv1.EditMessageResponse{Message: &feedbackv1.Message{Id: r.GetMessageId(), Body: r.GetBody()}}, f.record("EditMessage", r)
}

func (f *fakeFeedback) GetInsights(_ context.Context, r *feedbackv1.GetInsightsRequest) (*feedbackv1.GetInsightsResponse, error) {
	return &feedbackv1.GetInsightsResponse{Insights: &feedbackv1.Insights{Open: 2}}, f.record("GetInsights", r)
}

func (f *fakeFeedback) GetSettings(_ context.Context, r *feedbackv1.GetSettingsRequest) (*feedbackv1.GetSettingsResponse, error) {
	return &feedbackv1.GetSettingsResponse{Settings: &feedbackv1.FeedbackSettings{SignAs: "{first_name}"}}, f.record("GetSettings", r)
}

func (f *fakeFeedback) UpdateSettings(_ context.Context, r *feedbackv1.UpdateSettingsRequest) (*feedbackv1.UpdateSettingsResponse, error) {
	return &feedbackv1.UpdateSettingsResponse{Settings: r.GetSettings()}, f.record("UpdateSettings", r)
}

func (f *fakeFeedback) GetAttachmentURL(_ context.Context, r *feedbackv1.GetAttachmentURLRequest) (*feedbackv1.GetAttachmentURLResponse, error) {
	return &feedbackv1.GetAttachmentURLResponse{Url: "https://signed/x"}, f.record("GetAttachmentURL", r)
}

type adminList []models.User

func (a adminList) List(context.Context) ([]models.User, error) { return a, nil }

// memTemplates is an in-memory FeedbackTemplateRepository.
type memTemplates struct{ rows []harbor.FeedbackTemplate }

func (m *memTemplates) List(context.Context) ([]harbor.FeedbackTemplate, error) { return m.rows, nil }

func (m *memTemplates) Create(_ context.Context, t *harbor.FeedbackTemplate) error {
	t.ID = "6f1c2a8e-0000-4000-8000-00000000000" + string(rune('1'+len(m.rows)))
	m.rows = append(m.rows, *t)
	return nil
}

func (m *memTemplates) Update(_ context.Context, t *harbor.FeedbackTemplate) error {
	for i := range m.rows {
		if m.rows[i].ID == t.ID {
			m.rows[i] = *t
			return nil
		}
	}
	return sql.ErrNoRows
}

func (m *memTemplates) Delete(_ context.Context, id string) error {
	for i := range m.rows {
		if m.rows[i].ID == id {
			m.rows = append(m.rows[:i], m.rows[i+1:]...)
			return nil
		}
	}
	return sql.ErrNoRows
}

var signedIn = Operator{Email: "ops@ogen.app", Name: "Ops Person"}

type feedbackFixture struct {
	app       *fiber.App
	fake      *fakeFeedback
	templates *memTemplates
}

// newFeedbackFixture serves the handler over a real client and a live fake
// server, signed in as signedIn unless op says otherwise.
func newFeedbackFixture(t *testing.T, op Operator) *feedbackFixture {
	t.Helper()
	fake := &fakeFeedback{got: map[string]proto.Message{}}
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	gs := grpc.NewServer()
	feedbackv1.RegisterFeedbackAdminServiceServer(gs, fake)
	go func() { _ = gs.Serve(lis) }()
	t.Cleanup(gs.Stop)
	client, err := ogenfeedback.New(lis.Addr().String(), "tok")
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })
	tmpl := &memTemplates{}
	app := fiber.New()
	identity := func(*fiber.Ctx) (Operator, error) { return op, nil }
	NewFeedbackHandler(client, identity, adminList{{Email: "ira@ogen.app", Name: "Ira"}}, tmpl, FeedbackLinks{
		OgenAppURL: "https://app.ogen.test/", SentryOrgURL: "https://ogen.sentry.io",
	}).Register(app, passAuth)
	return &feedbackFixture{app: app, fake: fake, templates: tmpl}
}

func (fx *feedbackFixture) do(t *testing.T, method, path, body string) (int, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := fx.app.Test(req, 15000)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	raw, _ := io.ReadAll(resp.Body)
	out := map[string]any{}
	switch {
	case len(raw) > 0 && raw[0] == '{':
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatalf("decode %s: %v", raw, err)
		}
	case resp.StatusCode >= 400:
		// A bare fiber app renders an error as its plain message; the server's
		// error handler wraps the same message as {"error": ...}.
		out["error"] = string(raw)
	}
	return resp.StatusCode, out
}

func TestFeedbackEveryRouteReachesItsRPC(t *testing.T) {
	fx := newFeedbackFixture(t, signedIn)
	cases := []struct {
		method, path, body, rpc string
	}{
		{"GET", "/api/feedback?status=new,triaged&status=done&tier=pro&hasIssue=true&tag=calendar&from=2026-12-01T00:00:00Z", "", "ListFeedback"},
		{"GET", "/api/feedback/counts?status=new&type=bug", "", "CountByStatus"},
		{"GET", "/api/feedback/insights?type=bug", "", "GetInsights"},
		{"GET", "/api/feedback/settings", "", "GetSettings"},
		{"PUT", "/api/feedback/settings", `{"signAs":"{first_name} at Ogen","attachmentRetentionDays":90}`, "UpdateSettings"},
		{"GET", "/api/feedback/attachments/att-1/url", "", "GetAttachmentURL"},
		{"POST", "/api/feedback/status", `{"ids":["f1","f9"],"status":"done","message":"Shipped","notify":true}`, "SetStatus"},
		{"POST", "/api/feedback/duplicate", `{"ids":["f2"],"originalId":"f1"}`, "MarkDuplicate"},
		{"POST", "/api/feedback/assign", `{"ids":["f1"],"assigneeEmail":"ira@ogen.app"}`, "Assign"},
		{"PATCH", "/api/feedback/messages/m1", `{"body":"Edited"}`, "EditMessage"},
		{"PUT", "/api/feedback/f1/tags", `{"tags":["calendar"]}`, "SetTags"},
		{"POST", "/api/feedback/f1/messages", `{"body":"Which browser?","notify":true}`, "AddMessage"},
		{"GET", "/api/feedback/FB-7", "", "GetFeedback"},
	}
	for _, tc := range cases {
		code, body := fx.do(t, tc.method, tc.path, tc.body)
		if code != fiber.StatusOK {
			t.Errorf("%s %s = %d %v", tc.method, tc.path, code, body)
		}
		if fx.fake.got[tc.rpc] == nil {
			t.Errorf("%s %s didn't call %s", tc.method, tc.path, tc.rpc)
		}
	}

	list := fx.fake.got["ListFeedback"].(*feedbackv1.ListFeedbackRequest).GetFilter()
	if strings.Join(list.GetStatuses(), ",") != "new,triaged,done" || list.GetTierIds()[0] != "pro" || !list.GetHasIssue() ||
		list.GetTags()[0] != "calendar" || list.GetCreatedFrom() == nil {
		t.Errorf("list filter = %v", list)
	}
	if counts := fx.fake.got["CountByStatus"].(*feedbackv1.CountByStatusRequest).GetFilter(); len(counts.GetStatuses()) != 0 || counts.GetTypes()[0] != "bug" {
		t.Errorf("counts filter = %v", counts)
	}
	if get := fx.fake.got["GetFeedback"].(*feedbackv1.GetFeedbackRequest); get.GetNumber() != 7 {
		t.Errorf("FB-7 read as %v", get.GetKey())
	}
	st := fx.fake.got["SetStatus"].(*feedbackv1.SetStatusRequest)
	if st.GetSilent() || st.GetMessage() != "Shipped" {
		t.Errorf("status = %v", st)
	}
	if dup := fx.fake.got["MarkDuplicate"].(*feedbackv1.MarkDuplicateRequest); !dup.GetSilent() {
		t.Error("a merge without notify isn't silent")
	}
}

func TestFeedbackActorComesFromTheSession(t *testing.T) {
	fx := newFeedbackFixture(t, signedIn)
	code, _ := fx.do(t, "POST", "/api/feedback/status",
		`{"ids":["f1"],"status":"done","actor":{"kind":"linear","email":"spoof@evil.test","name":"Spoof"}}`)
	if code != fiber.StatusOK {
		t.Fatalf("status = %d", code)
	}
	a := fx.fake.got["SetStatus"].(*feedbackv1.SetStatusRequest).GetActor()
	if a.GetKind() != "admin" || a.GetEmail() != "ops@ogen.app" || a.GetName() != "Ops Person" {
		t.Errorf("actor = %v", a)
	}
	fx.do(t, "POST", "/api/feedback/f1/messages", `{"body":"x","actor":{"email":"spoof@evil.test"}}`)
	fx.do(t, "PUT", "/api/feedback/settings", `{"signAs":"{first_name}","actor":{"email":"spoof@evil.test"}}`)
	if a := fx.fake.got["AddMessage"].(*feedbackv1.AddMessageRequest).GetActor(); a.GetEmail() != "ops@ogen.app" {
		t.Errorf("AddMessage actor = %v", a)
	}
	if a := fx.fake.got["UpdateSettings"].(*feedbackv1.UpdateSettingsRequest).GetActor(); a.GetEmail() != "ops@ogen.app" {
		t.Errorf("UpdateSettings actor = %v", a)
	}
}

func TestFeedbackWriteWithoutAnEmailIs401(t *testing.T) {
	fx := newFeedbackFixture(t, Operator{})
	if code, _ := fx.do(t, "POST", "/api/feedback/assign", `{"ids":["f1"]}`); code != fiber.StatusUnauthorized {
		t.Errorf("status = %d, want 401", code)
	}
	if fx.fake.got["Assign"] != nil {
		t.Error("Ogen was called without an actor")
	}
}

func TestFeedbackShapeChecks(t *testing.T) {
	fx := newFeedbackFixture(t, signedIn)
	ids := make([]string, 101)
	for i := range ids {
		ids[i] = "f"
	}
	raw, _ := json.Marshal(map[string]any{"ids": ids, "status": "done"})
	for _, tc := range []struct{ method, path, body string }{
		{"POST", "/api/feedback/status", string(raw)},
		{"POST", "/api/feedback/assign", `{"ids":[]}`},
		{"PUT", "/api/feedback/f1/tags", `{"tags":["a","b","c","d","e","f","g","h","i","j","k"]}`},
		{"POST", "/api/feedback/f1/messages", `{"body":"` + strings.Repeat("x", 10_001) + `"}`},
		{"GET", "/api/feedback?ratingMin=9", ""},
		{"GET", "/api/feedback?from=yesterday", ""},
	} {
		if code, _ := fx.do(t, tc.method, tc.path, tc.body); code != fiber.StatusUnprocessableEntity {
			t.Errorf("%s %s = %d, want 422", tc.method, tc.path, code)
		}
	}
	if code, _ := fx.do(t, "GET", "/api/feedback/FB-x", ""); code != fiber.StatusNotFound {
		t.Errorf("FB-x = %d, want 404", code)
	}
}

func TestFeedbackErrorMapping(t *testing.T) {
	for _, tc := range []struct {
		code codes.Code
		want int
	}{
		{codes.InvalidArgument, fiber.StatusUnprocessableEntity},
		{codes.NotFound, fiber.StatusNotFound},
		{codes.FailedPrecondition, fiber.StatusConflict},
		{codes.Unavailable, fiber.StatusServiceUnavailable},
		{codes.Internal, fiber.StatusBadGateway},
		{codes.Unauthenticated, fiber.StatusBadGateway},
	} {
		fx := newFeedbackFixture(t, signedIn)
		fx.fake.err = status.Error(tc.code, "upstream says no")
		code, body := fx.do(t, "PATCH", "/api/feedback/messages/m1", `{"body":"x"}`)
		if code != tc.want {
			t.Errorf("%v = %d, want %d", tc.code, code, tc.want)
		}
		if tc.code == codes.InvalidArgument || tc.code == codes.FailedPrecondition {
			if body["error"] != "upstream says no" {
				t.Errorf("%v message = %v", tc.code, body["error"])
			}
		}
	}
}

func TestFeedbackUnavailable(t *testing.T) {
	app := fiber.New()
	NewFeedbackHandler(nil, func(*fiber.Ctx) (Operator, error) { return signedIn, nil }, adminList{}, &memTemplates{}, FeedbackLinks{}).Register(app, passAuth)
	fx := &feedbackFixture{app: app}
	for _, path := range []string{"/api/feedback", "/api/feedback/counts", "/api/feedback/insights"} {
		code, body := fx.do(t, "GET", path, "")
		if code != fiber.StatusOK || body["available"] != false || body["error"] == "" {
			t.Errorf("%s = %d %v, want a soft 200", path, code, body)
		}
	}
	if _, body := fx.do(t, "GET", "/api/feedback", ""); body["items"] == nil {
		t.Error("items = null, want []")
	}
	for _, tc := range []struct{ method, path, body string }{
		{"GET", "/api/feedback/f1", ""},
		{"POST", "/api/feedback/status", `{"ids":["f1"],"status":"done"}`},
		{"PUT", "/api/feedback/settings", `{}`},
	} {
		code, body := fx.do(t, tc.method, tc.path, tc.body)
		if code != fiber.StatusServiceUnavailable || body["error"] != "ogen_unavailable" {
			t.Errorf("%s %s = %d %v, want 503 ogen_unavailable", tc.method, tc.path, code, body)
		}
	}
}

// An Ogen that doesn't serve FeedbackAdminService yet answers Unimplemented:
// reads degrade softly and writes are 503, as when Ogen is down.
func TestFeedbackNotDeployedIsUnavailable(t *testing.T) {
	fx := newFeedbackFixture(t, signedIn)
	fx.fake.err = status.Error(codes.Unimplemented, "unknown service feedback.v1.FeedbackAdminService")
	for _, path := range []string{"/api/feedback", "/api/feedback/counts", "/api/feedback/insights"} {
		if code, body := fx.do(t, "GET", path, ""); code != fiber.StatusOK || body["available"] != false {
			t.Errorf("%s = %d %v, want a soft 200", path, code, body)
		}
	}
	if code, body := fx.do(t, "POST", "/api/feedback/assign", `{"ids":["f1"]}`); code != fiber.StatusServiceUnavailable || body["error"] != "ogen_unavailable" {
		t.Errorf("assign = %d %v, want 503 ogen_unavailable", code, body)
	}
}

func TestFeedbackAdminsAndTemplates(t *testing.T) {
	fx := newFeedbackFixture(t, signedIn)
	resp, err := fx.app.Test(httptest.NewRequest("GET", "/api/feedback/admins", nil))
	if err != nil {
		t.Fatal(err)
	}
	var admins []map[string]string
	_ = json.NewDecoder(resp.Body).Decode(&admins)
	if len(admins) != 1 || admins[0]["email"] != "ira@ogen.app" || admins[0]["name"] != "Ira" {
		t.Errorf("admins = %v", admins)
	}

	if code, links := fx.do(t, "GET", "/api/feedback/config", ""); code != fiber.StatusOK ||
		links["ogenAppUrl"] != "https://app.ogen.test" || links["sentryOrgUrl"] != "https://ogen.sentry.io" {
		t.Errorf("config = %d %v", code, links)
	}

	code, created := fx.do(t, "POST", "/api/feedback/templates", `{"title":"  Thanks  ","body":"Hi {first_name}"}`)
	if code != fiber.StatusCreated || created["title"] != "Thanks" || created["updatedBy"] != "ops@ogen.app" {
		t.Fatalf("create = %d %v", code, created)
	}
	id := created["id"].(string)
	if code, got := fx.do(t, "PUT", "/api/feedback/templates/"+id, `{"title":"Thanks!","body":"Hi","position":3}`); code != fiber.StatusOK || got["position"] != float64(3) {
		t.Errorf("update = %d %v", code, got)
	}
	for _, tc := range []struct {
		method, path, body string
		want               int
	}{
		{"POST", "/api/feedback/templates", `{"title":"","body":"x"}`, fiber.StatusUnprocessableEntity},
		{"POST", "/api/feedback/templates", `{"title":"` + strings.Repeat("x", 61) + `","body":"x"}`, fiber.StatusUnprocessableEntity},
		{"POST", "/api/feedback/templates", `{"title":"x","body":"` + strings.Repeat("x", 2001) + `"}`, fiber.StatusUnprocessableEntity},
		{"PUT", "/api/feedback/templates/not-a-uuid", `{"title":"x","body":"x"}`, fiber.StatusNotFound},
		{"PUT", "/api/feedback/templates/00000000-0000-4000-8000-000000000000", `{"title":"x","body":"x"}`, fiber.StatusNotFound},
		{"DELETE", "/api/feedback/templates/" + id, "", fiber.StatusNoContent},
		{"DELETE", "/api/feedback/templates/" + id, "", fiber.StatusNotFound},
	} {
		if code, body := fx.do(t, tc.method, tc.path, tc.body); code != tc.want {
			t.Errorf("%s %s = %d %v, want %d", tc.method, tc.path, code, body, tc.want)
		}
	}
	if fx.fake.got["GetFeedback"] != nil {
		t.Error("a fixed route fell through to /api/feedback/:ref")
	}
}
