package ogenfeedback

import (
	"context"
	"errors"
	"net"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/types/known/structpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	feedbackv1 "github.com/ogen-app/harbor/gen/feedback/v1"
)

// fakeServer stands in for Ogen's FeedbackAdminService: it records the bearer
// token and the requests it got, and answers with canned data so the mapping
// is exercised both ways.
type fakeServer struct {
	feedbackv1.UnimplementedFeedbackAdminServiceServer
	gotAuth    string
	list       *feedbackv1.ListFeedbackRequest
	get        *feedbackv1.GetFeedbackRequest
	setStatus  *feedbackv1.SetStatusRequest
	addMessage *feedbackv1.AddMessageRequest
	insights   *feedbackv1.GetInsightsRequest
	settings   *feedbackv1.UpdateSettingsRequest
}

func (s *fakeServer) auth(ctx context.Context) {
	if md, ok := metadata.FromIncomingContext(ctx); ok {
		if v := md.Get("authorization"); len(v) > 0 {
			s.gotAuth = v[0]
		}
	}
}

var created = time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)

func summary(id string) *feedbackv1.FeedbackSummary {
	return &feedbackv1.FeedbackSummary{
		Id: id, Number: 42, DisplayId: "FB-42", Type: "bug", Status: "new", Title: "Calendar crash",
		Tester:     &feedbackv1.Tester{UserId: "u1", Name: "Ann", Email: "ann@acme.test", Role: "owner"},
		Workspace:  &feedbackv1.Workspace{TenantId: "acme", Name: "Acme", Groups: []*feedbackv1.Group{{Id: "g1", Name: "Beta"}}},
		IssueLinks: []*feedbackv1.IssueLink{{Key: "CON-700", StateType: "started", SyncedAt: timestamppb.New(created)}},
		CreatedAt:  timestamppb.New(created), UpdatedAt: timestamppb.New(created),
	}
}

func (s *fakeServer) ListFeedback(ctx context.Context, req *feedbackv1.ListFeedbackRequest) (*feedbackv1.ListFeedbackResponse, error) {
	s.auth(ctx)
	s.list = req
	return &feedbackv1.ListFeedbackResponse{Items: []*feedbackv1.FeedbackSummary{summary("f1")}, NextPageToken: "next"}, nil
}

func (s *fakeServer) GetFeedback(ctx context.Context, req *feedbackv1.GetFeedbackRequest) (*feedbackv1.GetFeedbackResponse, error) {
	s.auth(ctx)
	s.get = req
	details, _ := structpb.NewStruct(map[string]any{"browser": "Firefox"})
	return &feedbackv1.GetFeedbackResponse{
		Feedback: &feedbackv1.Feedback{Summary: summary("f1"), Message: "It crashes", Details: details},
		Timeline: []*feedbackv1.TimelineEntry{
			{Entry: &feedbackv1.TimelineEntry_Event{Event: &feedbackv1.Event{Kind: "status", ToStatus: "in_review", Actor: &feedbackv1.Actor{Kind: "admin", Email: "ops@ogen.app"}}}},
			{Entry: &feedbackv1.TimelineEntry_Message{Message: &feedbackv1.Message{Id: "m1", Body: "On it", AuthorLabel: "Ira · Ogen team"}}},
		},
		DuplicateOf: summary("root"),
	}, nil
}

func (s *fakeServer) SetStatus(ctx context.Context, req *feedbackv1.SetStatusRequest) (*feedbackv1.SetStatusResponse, error) {
	s.auth(ctx)
	s.setStatus = req
	return &feedbackv1.SetStatusResponse{
		Updated: []*feedbackv1.FeedbackSummary{summary("f1")},
		Skipped: []*feedbackv1.Skipped{{Id: "f2", Reason: "not_found"}},
	}, nil
}

func (s *fakeServer) AddMessage(ctx context.Context, req *feedbackv1.AddMessageRequest) (*feedbackv1.AddMessageResponse, error) {
	s.auth(ctx)
	s.addMessage = req
	return &feedbackv1.AddMessageResponse{Message: &feedbackv1.Message{Id: "m2", Body: req.GetBody()}, Feedback: summary(req.GetFeedbackId())}, nil
}

func (s *fakeServer) GetInsights(ctx context.Context, req *feedbackv1.GetInsightsRequest) (*feedbackv1.GetInsightsResponse, error) {
	s.auth(ctx)
	s.insights = req
	return &feedbackv1.GetInsightsResponse{Insights: &feedbackv1.Insights{
		Open: 3, Weekly: []*feedbackv1.WeekByType{{WeekStart: timestamppb.New(created), Counts: map[string]int32{"bug": 2}}},
	}}, nil
}

func (s *fakeServer) UpdateSettings(ctx context.Context, req *feedbackv1.UpdateSettingsRequest) (*feedbackv1.UpdateSettingsResponse, error) {
	s.auth(ctx)
	s.settings = req
	return &feedbackv1.UpdateSettingsResponse{Settings: req.GetSettings()}, nil
}

func newClient(t *testing.T, fake *fakeServer) *Client {
	t.Helper()
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	gs := grpc.NewServer()
	feedbackv1.RegisterFeedbackAdminServiceServer(gs, fake)
	go func() { _ = gs.Serve(lis) }()
	t.Cleanup(gs.Stop)
	client, err := New(lis.Addr().String(), "tok-123")
	if err != nil || client == nil {
		t.Fatalf("New: %v, %v", client, err)
	}
	t.Cleanup(func() { _ = client.Close() })
	return client
}

func TestClientListMapsTheFilter(t *testing.T) {
	fake := &fakeServer{}
	c := newClient(t, fake)
	from := created.Add(-24 * time.Hour)
	res, err := c.List(t.Context(), Filter{
		Statuses: []string{"new"}, TierIDs: []string{"pro"}, HasIssue: new(true), RatingMin: 4,
		Query: "crash", From: &from, Tags: []string{"calendar"},
	}, "newest", 25, "cursor")
	if err != nil {
		t.Fatal(err)
	}
	if fake.gotAuth != "Bearer tok-123" {
		t.Errorf("auth = %q", fake.gotAuth)
	}
	f := fake.list.GetFilter()
	if f.GetStatuses()[0] != "new" || f.GetTierIds()[0] != "pro" || !f.GetHasIssue() || f.HasAttachments != nil ||
		f.GetRatingMin() != 4 || f.GetQuery() != "crash" || !f.GetCreatedFrom().AsTime().Equal(from) || f.CreatedTo != nil || f.GetTags()[0] != "calendar" {
		t.Errorf("filter = %v", f)
	}
	if fake.list.GetSort() != "newest" || fake.list.GetPageSize() != 25 || fake.list.GetPageToken() != "cursor" {
		t.Errorf("paging = %v", fake.list)
	}
	if len(res.Items) != 1 || res.NextPageToken != "next" {
		t.Fatalf("res = %+v", res)
	}
	it := res.Items[0]
	if it.DisplayID != "FB-42" || it.Tester.Email != "ann@acme.test" || it.Workspace.Groups[0].Name != "Beta" ||
		it.IssueLinks[0].SyncedAt == nil || it.ClosedAt != nil || it.Tags == nil {
		t.Errorf("item = %+v", it)
	}
}

func TestClientGetByNumber(t *testing.T) {
	fake := &fakeServer{}
	c := newClient(t, fake)
	d, err := c.Get(t.Context(), "", 42)
	if err != nil {
		t.Fatal(err)
	}
	if fake.get.GetNumber() != 42 {
		t.Errorf("key = %v", fake.get.GetKey())
	}
	if d.Feedback.Details["browser"] != "Firefox" || d.DuplicateOf == nil || d.DuplicateOf.ID != "root" {
		t.Errorf("detail = %+v", d)
	}
	if len(d.Timeline) != 2 || d.Timeline[0].Event == nil || d.Timeline[0].Event.Actor.Email != "ops@ogen.app" || d.Timeline[1].Message.AuthorLabel != "Ira · Ogen team" {
		t.Errorf("timeline = %+v", d.Timeline)
	}
	if _, err := c.Get(t.Context(), "f1", 0); err != nil || fake.get.GetId() != "f1" {
		t.Errorf("by id: %v, %v", fake.get, err)
	}
}

func TestClientWritesCarryTheActor(t *testing.T) {
	fake := &fakeServer{}
	c := newClient(t, fake)
	admin := Actor{Kind: "admin", Email: "ops@ogen.app", Name: "Ops"}
	res, err := c.SetStatus(t.Context(), []string{"f1", "f2"}, "rejected", "wont_do", "Not now", true, admin)
	if err != nil {
		t.Fatal(err)
	}
	r := fake.setStatus
	if r.GetStatus() != "rejected" || r.GetReason() != "wont_do" || r.GetMessage() != "Not now" || !r.GetSilent() || r.GetActor().GetEmail() != "ops@ogen.app" || r.GetActor().GetKind() != "admin" {
		t.Errorf("request = %v", r)
	}
	if len(res.Updated) != 1 || len(res.Skipped) != 1 || res.Skipped[0].Reason != "not_found" {
		t.Errorf("result = %+v", res)
	}

	msg, err := c.AddMessage(t.Context(), MessageInput{FeedbackID: "f1", Body: "Thanks", NextStatus: "done"}, admin)
	if err != nil {
		t.Fatal(err)
	}
	if fake.addMessage.GetNextStatus() != "done" || fake.addMessage.GetActor().GetName() != "Ops" || msg.Message.Body != "Thanks" || msg.Feedback.ID != "f1" {
		t.Errorf("message = %v -> %+v", fake.addMessage, msg)
	}

	s, err := c.UpdateSettings(t.Context(), Settings{Prompts: map[string]bool{"day_14": true}, AttachmentRetentionDays: 90, SignAs: "{first_name}"}, admin)
	if err != nil {
		t.Fatal(err)
	}
	if fake.settings.GetActor().GetEmail() != "ops@ogen.app" || s.AttachmentRetentionDays != 90 || !s.Prompts["day_14"] {
		t.Errorf("settings = %v -> %+v", fake.settings, s)
	}
}

func TestClientInsights(t *testing.T) {
	fake := &fakeServer{}
	c := newClient(t, fake)
	in, err := c.GetInsights(t.Context(), InsightsQuery{Types: []string{"bug"}})
	if err != nil {
		t.Fatal(err)
	}
	if fake.insights.From != nil || fake.insights.GetTypes()[0] != "bug" {
		t.Errorf("request = %v", fake.insights)
	}
	if in.Open != 3 || len(in.Weekly) != 1 || in.Weekly[0].Counts["bug"] != 2 || in.TopIssues == nil || in.ByGroup == nil {
		t.Errorf("insights = %+v", in)
	}
}

func TestNilClientIsUnavailable(t *testing.T) {
	c, err := New("", "tok")
	if err != nil || c != nil {
		t.Fatalf("New without addr = %v, %v", c, err)
	}
	if _, err := c.List(t.Context(), Filter{}, "", 0, ""); !errors.Is(err, ErrUnavailable) {
		t.Errorf("List on nil client: %v", err)
	}
	if err := c.Close(); err != nil {
		t.Errorf("Close on nil client: %v", err)
	}
}
