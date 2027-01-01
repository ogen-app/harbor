package handlers

import (
	"context"
	"encoding/json"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	emailv1 "github.com/ogen-app/harbor/gen/email/v1"
	"github.com/ogen-app/harbor/src/repository/ogenmarketing"
)

// fakeJourneys answers the journey RPCs: it records the requests and returns
// a canned error when set.
type fakeJourneys struct {
	emailv1.UnimplementedMarketingAdminServiceServer
	err       error
	saveReq   *emailv1.SaveJourneyVersionRequest
	statusReq *emailv1.SetJourneyStatusRequest
	peopleReq *emailv1.ListJourneyPeopleRequest
	createReq *emailv1.CreateJourneyRequest
}

func onboarding() *emailv1.Journey {
	return &emailv1.Journey{
		Id: "ej-onboarding", Key: "onboarding", Name: "Onboarding", Trigger: "workspace_created", Status: "live", CurrentVersion: 1,
		Steps: []*emailv1.JourneyStep{
			{Uid: "s-welcome", TemplateKey: "welcome", Wait: &emailv1.JourneyWait{}},
			{Uid: "s-day2", TemplateKey: "drip_day2", Wait: &emailv1.JourneyWait{Days: 2}, Topic: "tips_onboarding",
				Window: &emailv1.JourneyWindow{From: "09:00", To: "17:00"},
				Skip:   []*emailv1.JourneyRule{{Rule: "has_connected_account"}}},
		},
		Stats:     &emailv1.JourneyStats{Waiting: 37, Sent: 1214, Opened: 700},
		CreatedAt: timestamppb.New(time.Unix(1000, 0)),
	}
}

func (f *fakeJourneys) ListJourneys(context.Context, *emailv1.ListJourneysRequest) (*emailv1.ListJourneysResponse, error) {
	if f.err != nil {
		return nil, f.err
	}
	return &emailv1.ListJourneysResponse{Journeys: []*emailv1.Journey{onboarding()}}, nil
}

func (f *fakeJourneys) GetJourney(context.Context, *emailv1.GetJourneyRequest) (*emailv1.GetJourneyResponse, error) {
	if f.err != nil {
		return nil, f.err
	}
	return &emailv1.GetJourneyResponse{Journey: onboarding(), StepStats: []*emailv1.JourneyStepStats{
		{Uid: "s-welcome", Stats: &emailv1.JourneyStats{Sent: 1214}},
		{Uid: "s-day2", Stats: &emailv1.JourneyStats{Sent: 702, Skipped: 498}},
	}}, nil
}

func (f *fakeJourneys) CreateJourney(_ context.Context, req *emailv1.CreateJourneyRequest) (*emailv1.CreateJourneyResponse, error) {
	f.createReq = req
	if f.err != nil {
		return nil, f.err
	}
	return &emailv1.CreateJourneyResponse{Journey: &emailv1.Journey{Id: "ej-new", Key: req.GetKey(), Name: req.GetName(), Status: "draft"}}, nil
}

func (f *fakeJourneys) SaveJourneyVersion(_ context.Context, req *emailv1.SaveJourneyVersionRequest) (*emailv1.SaveJourneyVersionResponse, error) {
	f.saveReq = req
	if f.err != nil {
		return nil, f.err
	}
	j := onboarding()
	j.CurrentVersion = 2
	j.Steps = req.GetSteps()
	return &emailv1.SaveJourneyVersionResponse{Journey: j}, nil
}

func (f *fakeJourneys) SetJourneyStatus(_ context.Context, req *emailv1.SetJourneyStatusRequest) (*emailv1.SetJourneyStatusResponse, error) {
	f.statusReq = req
	if f.err != nil {
		return nil, f.err
	}
	j := onboarding()
	j.Status = req.GetStatus()
	return &emailv1.SetJourneyStatusResponse{Journey: j}, nil
}

func (f *fakeJourneys) ListJourneyVersions(context.Context, *emailv1.ListJourneyVersionsRequest) (*emailv1.ListJourneyVersionsResponse, error) {
	return &emailv1.ListJourneyVersionsResponse{Versions: []*emailv1.JourneyVersion{{Version: 1, CreatedBy: "system", Steps: onboarding().GetSteps()}}}, f.err
}

func (f *fakeJourneys) ListJourneyPeople(_ context.Context, req *emailv1.ListJourneyPeopleRequest) (*emailv1.ListJourneyPeopleResponse, error) {
	f.peopleReq = req
	if f.err != nil {
		return nil, f.err
	}
	return &emailv1.ListJourneyPeopleResponse{People: []*emailv1.JourneyPerson{{
		UserId: "u1", Email: "jonas@fjordmedia.no", Name: "Jonas Berg", TenantName: "Fjord Media", State: "waiting",
		StepUid: "s-day2", TemplateKey: "drip_day2", At: timestamppb.New(time.Unix(3000, 0)),
	}}, NextPageToken: "p2"}, nil
}

func newJourneysApp(t *testing.T, fake *fakeJourneys) *fiber.App {
	t.Helper()
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	gs := grpc.NewServer()
	emailv1.RegisterMarketingAdminServiceServer(gs, fake)
	go func() { _ = gs.Serve(lis) }()
	t.Cleanup(gs.Stop)

	client, err := ogenmarketing.New(lis.Addr().String(), "tok")
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })

	app := fiber.New()
	NewMarketingJourneysHandler(client, fixedOperator).Register(app, passAuth)
	return app
}

// With no client every read answers available:false with never-null lists;
// writes are hard 503s.
func TestJourneys_Unavailable(t *testing.T) {
	app := fiber.New()
	NewMarketingJourneysHandler(nil, fixedOperator).Register(app, passAuth)

	for _, path := range []string{
		"/api/marketing/journeys", "/api/marketing/journeys/ej-onboarding",
		"/api/marketing/journeys/ej-onboarding/versions", "/api/marketing/journeys/ej-onboarding/people",
	} {
		code, body := doJSON(t, app, "GET", path, "")
		if code != fiber.StatusOK {
			t.Fatalf("%s: status = %d, want 200", path, code)
		}
		var got map[string]any
		if err := json.Unmarshal(body, &got); err != nil {
			t.Fatalf("%s: decode: %v", path, err)
		}
		if got["available"] != false {
			t.Errorf("%s: available = %v, want false", path, got["available"])
		}
		if v, ok := got["items"]; ok && v == nil {
			t.Errorf("%s: items is null, want []", path)
		}
	}
	for _, tc := range []struct{ method, path, body string }{
		{"POST", "/api/marketing/journeys", `{"key":"win_back","name":"Win back"}`},
		{"POST", "/api/marketing/journeys/ej-onboarding/versions", `{"steps":[{"templateKey":"welcome"}]}`},
		{"POST", "/api/marketing/journeys/ej-onboarding/status", `{"status":"paused"}`},
	} {
		if code, _ := doJSON(t, app, tc.method, tc.path, tc.body); code != fiber.StatusServiceUnavailable {
			t.Errorf("%s %s: status = %d, want 503", tc.method, tc.path, code)
		}
	}
}

// A journey reads with its steps (window, rules, topic) and a count per step.
func TestJourneys_GetShape(t *testing.T) {
	app := newJourneysApp(t, &fakeJourneys{})

	code, body := doJSON(t, app, "GET", "/api/marketing/journeys/ej-onboarding", "")
	if code != fiber.StatusOK {
		t.Fatalf("status = %d, body = %s", code, body)
	}
	var got struct {
		Available bool                             `json:"available"`
		Journey   ogenmarketing.Journey            `json:"journey"`
		StepStats []ogenmarketing.JourneyStepStats `json:"stepStats"`
	}
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatal(err)
	}
	if !got.Available || got.Journey.Status != "live" || len(got.Journey.Steps) != 2 || len(got.StepStats) != 2 {
		t.Fatalf("got %+v", got)
	}
	welcome, day2 := got.Journey.Steps[0], got.Journey.Steps[1]
	if welcome.Window != nil || welcome.Skip == nil || len(welcome.Skip) != 0 {
		t.Errorf("welcome = %+v: want no window and an empty (not null) skip", welcome)
	}
	if day2.Window == nil || day2.Window.From != "09:00" || day2.Skip[0].Rule != "has_connected_account" || day2.Skip[0].Params == nil || day2.Topic != "tips_onboarding" {
		t.Errorf("day2 = %+v", day2)
	}
	if got.StepStats[1].Stats.Skipped != 498 {
		t.Errorf("step stats = %+v", got.StepStats)
	}
}

func TestJourneys_SaveVersion(t *testing.T) {
	fake := &fakeJourneys{}
	app := newJourneysApp(t, fake)

	body := `{"baseVersion":1,"description":"","steps":[
		{"uid":"s-welcome","templateKey":"welcome","wait":{"days":0,"hours":0},"window":null,"skip":[],"topic":""},
		{"uid":"","templateKey":"drip_day2","wait":{"days":2,"hours":3},"window":{"from":"09:00","to":"17:00"},
		 "skip":[{"rule":"billing_status_in","params":["on_trial","active"]}],"topic":"tips_onboarding"}]}`
	code, out := doJSON(t, app, "POST", "/api/marketing/journeys/ej-onboarding/versions", body)
	if code != fiber.StatusOK || !strings.Contains(string(out), `"currentVersion":2`) {
		t.Fatalf("status = %d, body = %s", code, out)
	}
	r := fake.saveReq
	if r.GetId() != "ej-onboarding" || r.BaseVersion == nil || r.GetBaseVersion() != 1 || r.Description == nil || r.GetDescription() != "" || r.GetActorEmail() != "op@getogen.com" {
		t.Errorf("save request = %+v", r)
	}
	steps := r.GetSteps()
	if len(steps) != 2 || steps[0].GetWindow() != nil || steps[1].GetUid() != "" || steps[1].GetWait().GetHours() != 3 ||
		steps[1].GetWindow().GetTo() != "17:00" || steps[1].GetSkip()[0].GetParams()[1] != "active" {
		t.Errorf("steps = %+v", steps)
	}

	// No base version or description leaves them unset, so Ogen skips the
	// check and keeps the description.
	doJSON(t, app, "POST", "/api/marketing/journeys/ej-onboarding/versions", `{"steps":[{"templateKey":"welcome"}]}`)
	if fake.saveReq.BaseVersion != nil || fake.saveReq.Description != nil {
		t.Errorf("unset fields sent: base = %v, description = %v", fake.saveReq.BaseVersion, fake.saveReq.Description)
	}

	fake.saveReq = nil
	if code, _ := doJSON(t, app, "POST", "/api/marketing/journeys/ej-onboarding/versions", `{"steps":[]}`); code != fiber.StatusUnprocessableEntity || fake.saveReq != nil {
		t.Errorf("no steps: status = %d, want 422 without calling Ogen", code)
	}

	fake.err = status.Error(codes.InvalidArgument, `invalid journey: step 2: unknown template "foo"`)
	if code, out := doJSON(t, app, "POST", "/api/marketing/journeys/ej-onboarding/versions", body); code != fiber.StatusBadRequest || !strings.Contains(string(out), "step 2") {
		t.Errorf("invalid step: status = %d, body = %s", code, out)
	}
	fake.err = status.Error(codes.FailedPrecondition, "the journey changed since the edit started, or is archived")
	if code, _ := doJSON(t, app, "POST", "/api/marketing/journeys/ej-onboarding/versions", body); code != fiber.StatusConflict {
		t.Errorf("stale base: status = %d, want 409", code)
	}
}

func TestJourneys_Status(t *testing.T) {
	fake := &fakeJourneys{}
	app := newJourneysApp(t, fake)

	code, body := doJSON(t, app, "POST", "/api/marketing/journeys/ej-onboarding/status", `{"status":"paused"}`)
	if code != fiber.StatusOK || !strings.Contains(string(body), `"status":"paused"`) || fake.statusReq.GetActorEmail() != "op@getogen.com" {
		t.Fatalf("status = %d, body = %s, req = %+v", code, body, fake.statusReq)
	}
	// There's no way back to draft.
	fake.statusReq = nil
	if code, _ := doJSON(t, app, "POST", "/api/marketing/journeys/ej-onboarding/status", `{"status":"draft"}`); code != fiber.StatusUnprocessableEntity || fake.statusReq != nil {
		t.Errorf("draft: status = %d, want 422 without calling Ogen", code)
	}
	fake.err = status.Error(codes.FailedPrecondition, "journey status change refused: only a live journey can be paused")
	if code, body := doJSON(t, app, "POST", "/api/marketing/journeys/ej-onboarding/status", `{"status":"paused"}`); code != fiber.StatusConflict || !strings.Contains(string(body), "only a live journey") {
		t.Errorf("refused: status = %d, body = %s", code, body)
	}
}

func TestJourneys_PeopleAndCreate(t *testing.T) {
	fake := &fakeJourneys{}
	app := newJourneysApp(t, fake)

	code, body := doJSON(t, app, "GET", "/api/marketing/journeys/ej-onboarding/people?state=waiting&pageToken=p1", "")
	if code != fiber.StatusOK || !strings.Contains(string(body), `"nextPageToken":"p2"`) || !strings.Contains(string(body), `"stepUid":"s-day2"`) {
		t.Fatalf("status = %d, body = %s", code, body)
	}
	if fake.peopleReq.GetState() != "waiting" || fake.peopleReq.GetPageToken() != "p1" {
		t.Errorf("people request = %+v", fake.peopleReq)
	}
	if code, _ := doJSON(t, app, "GET", "/api/marketing/journeys/ej-onboarding/people?state=gone", ""); code != fiber.StatusUnprocessableEntity {
		t.Errorf("bad state: status = %d, want 422", code)
	}

	code, body = doJSON(t, app, "POST", "/api/marketing/journeys", `{"key":" win_back ","name":"Win back","trigger":"workspace_created"}`)
	if code != fiber.StatusCreated || fake.createReq.GetKey() != "win_back" || fake.createReq.GetActorEmail() != "op@getogen.com" {
		t.Fatalf("create: status = %d, body = %s, req = %+v", code, body, fake.createReq)
	}
	fake.err = status.Error(codes.AlreadyExists, "a journey with that key exists")
	if code, _ := doJSON(t, app, "POST", "/api/marketing/journeys", `{"key":"onboarding","name":"Again"}`); code != fiber.StatusConflict {
		t.Errorf("taken key: status = %d, want 409", code)
	}
}
