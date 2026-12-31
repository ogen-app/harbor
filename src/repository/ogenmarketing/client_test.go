package ogenmarketing

import (
	"bytes"
	"context"
	"errors"
	"net"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/types/known/timestamppb"

	emailv1 "github.com/ogen-app/harbor/gen/email/v1"
)

// fakeServer stands in for Ogen's MarketingAdminService. It records the
// bearer token and the requests it received, and answers canned data so the
// mapping is exercised in both directions over a real connection.
type fakeServer struct {
	emailv1.UnimplementedMarketingAdminServiceServer
	gotAuth     string
	listReq     *emailv1.ListContactsRequest
	topicsReq   *emailv1.UpdateContactTopicsRequest
	previewReq  *emailv1.PreviewAudienceRequest
	createReq   *emailv1.CreateAudienceRequest
	commitReq   *emailv1.CommitImportRequest
	commitBytes int
}

func (s *fakeServer) auth(ctx context.Context) {
	if md, ok := metadata.FromIncomingContext(ctx); ok {
		if v := md.Get("authorization"); len(v) > 0 {
			s.gotAuth = v[0]
		}
	}
}

func (s *fakeServer) ListContacts(ctx context.Context, req *emailv1.ListContactsRequest) (*emailv1.ListContactsResponse, error) {
	s.auth(ctx)
	s.listReq = req
	return &emailv1.ListContactsResponse{
		Contacts: []*emailv1.Contact{{
			Id:        "c1",
			Email:     "anna@brightsidebakery.com",
			Name:      "Anna Petrenko",
			AccountId: "acc1",
			Source:    "account",
			Status:    "some_topics_off",
			Topics: []*emailv1.ContactTopic{
				{Key: "product_updates", Subscribed: true, Source: "default"},
				{Key: "offers_events", Subscribed: false, Source: "operator", ChangedAt: timestamppb.New(time.Unix(2000, 0)), ChangedBy: "ops@ogen.app"},
			},
			CreatedAt:  timestamppb.New(time.Unix(1000, 0)),
			Workspaces: []*emailv1.ContactWorkspace{{TenantId: "t1", TenantName: "Brightside Bakery", Role: "owner", TierName: "Pro", WeeklyReport: true}},
		}, {Id: "c2", Email: "lead@example.com", Source: "import", Status: "pending"}},
		NextPageToken: "next",
	}, nil
}

func (s *fakeServer) UpdateContactTopics(ctx context.Context, req *emailv1.UpdateContactTopicsRequest) (*emailv1.UpdateContactTopicsResponse, error) {
	s.auth(ctx)
	s.topicsReq = req
	return &emailv1.UpdateContactTopicsResponse{Contact: &emailv1.Contact{Id: req.GetId(), Status: "subscribed"}}, nil
}

func (s *fakeServer) PreviewAudience(ctx context.Context, req *emailv1.PreviewAudienceRequest) (*emailv1.PreviewAudienceResponse, error) {
	s.auth(ctx)
	s.previewReq = req
	return &emailv1.PreviewAudienceResponse{
		Count:          412,
		WorkspaceCount: 371,
		Sample:         []*emailv1.Contact{{Id: "c1"}},
		Topics:         []*emailv1.TopicReach{{Key: "product_updates", Reach: 398}},
	}, nil
}

func (s *fakeServer) CreateAudience(ctx context.Context, req *emailv1.CreateAudienceRequest) (*emailv1.CreateAudienceResponse, error) {
	s.auth(ctx)
	s.createReq = req
	return &emailv1.CreateAudienceResponse{Audience: &emailv1.Audience{
		Id: "a1", Name: req.GetName(), Kind: req.GetKind(), Rules: req.GetRules(), MemberCount: 412,
	}}, nil
}

func (s *fakeServer) CommitImport(ctx context.Context, req *emailv1.CommitImportRequest) (*emailv1.CommitImportResponse, error) {
	s.auth(ctx)
	s.commitReq = req
	s.commitBytes = len(req.GetCsv())
	return &emailv1.CommitImportResponse{Created: 61, Existing: 19, Suppressed: 2, Invalid: 5, ConfirmationsSent: 61, ListId: "l1"}, nil
}

func newClient(t *testing.T, fake *fakeServer) *Client {
	t.Helper()
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	// Ogen's internal listener takes up to 64 MiB per message.
	gs := grpc.NewServer(grpc.MaxRecvMsgSize(64 << 20))
	emailv1.RegisterMarketingAdminServiceServer(gs, fake)
	go func() { _ = gs.Serve(lis) }()
	t.Cleanup(gs.Stop)

	client, err := New(lis.Addr().String(), "tok-123")
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })
	return client
}

// TestListContactsRoundTrip proves the dial, the bearer token, the filter
// request fields and the Contact mapping, including the unset timestamps.
func TestListContactsRoundTrip(t *testing.T) {
	fake := &fakeServer{}
	client := newClient(t, fake)

	q := ContactQuery{
		Conditions: []Condition{{Field: "tier", Op: "is", Values: []string{"pro", "business"}}},
		Query:      "anna",
		AudienceID: "a1",
	}
	page, err := client.ListContacts(t.Context(), q, 50, "cursor")
	if err != nil {
		t.Fatalf("ListContacts: %v", err)
	}
	if fake.gotAuth != "Bearer tok-123" {
		t.Errorf("authorization = %q", fake.gotAuth)
	}
	req := fake.listReq
	if req.GetQuery() != "anna" || req.GetAudienceId() != "a1" || req.GetPageSize() != 50 || req.GetPageToken() != "cursor" {
		t.Errorf("list request = %+v", req)
	}
	if len(req.GetConditions()) != 1 || req.GetConditions()[0].GetField() != "tier" || len(req.GetConditions()[0].GetValues()) != 2 {
		t.Errorf("conditions = %+v", req.GetConditions())
	}
	if page.NextPageToken != "next" || len(page.Items) != 2 {
		t.Fatalf("page = %+v", page)
	}
	c := page.Items[0]
	if c.Status != "some_topics_off" || c.AccountID != "acc1" || len(c.Topics) != 2 || len(c.Workspaces) != 1 {
		t.Errorf("contact = %+v", c)
	}
	if c.Topics[0].ChangedAt != nil || c.Topics[1].ChangedAt == nil || c.Topics[1].ChangedBy != "ops@ogen.app" {
		t.Errorf("topics = %+v", c.Topics)
	}
	if c.Consent != nil || c.ConfirmedAt != nil || c.LastActiveAt != nil {
		t.Errorf("unset fields should map to nil: %+v", c)
	}
	if !c.Workspaces[0].WeeklyReport || c.Workspaces[0].TierName != "Pro" {
		t.Errorf("workspace = %+v", c.Workspaces[0])
	}
	if p := page.Items[1]; p.Topics == nil || p.Workspaces == nil {
		t.Errorf("empty slices should be non-nil: %+v", p)
	}
}

// TestWritesCarryTheActor proves the operator reaches Ogen on a write.
func TestWritesCarryTheActor(t *testing.T) {
	fake := &fakeServer{}
	client := newClient(t, fake)

	got, err := client.UpdateContactTopics(t.Context(), "c1", map[string]bool{"offers_events": true}, "ops@ogen.app")
	if err != nil {
		t.Fatalf("UpdateContactTopics: %v", err)
	}
	if got.ID != "c1" || got.Status != "subscribed" {
		t.Errorf("contact = %+v", got)
	}
	if fake.topicsReq.GetActorEmail() != "ops@ogen.app" || !fake.topicsReq.GetTopics()["offers_events"] {
		t.Errorf("topics request = %+v", fake.topicsReq)
	}

	rules := &Rules{Match: "all", Conditions: []Condition{{Field: "role", Op: "is", Values: []string{"owner"}}}}
	a, err := client.CreateAudience(t.Context(), AudienceInput{Name: "Owners", Kind: "segment", Rules: rules}, "ops@ogen.app")
	if err != nil {
		t.Fatalf("CreateAudience: %v", err)
	}
	if fake.createReq.GetActorEmail() != "ops@ogen.app" || fake.createReq.GetRules().GetConditions()[0].GetField() != "role" {
		t.Errorf("create request = %+v", fake.createReq)
	}
	if a.Rules == nil || a.Rules.Match != "all" || a.MemberCount != 412 {
		t.Errorf("audience = %+v", a)
	}
}

// TestPreviewTargets proves the oneof: rules when given, else the audience id.
func TestPreviewTargets(t *testing.T) {
	fake := &fakeServer{}
	client := newClient(t, fake)

	p, err := client.PreviewAudience(t.Context(), &Rules{Match: "any"}, "")
	if err != nil {
		t.Fatalf("PreviewAudience: %v", err)
	}
	if fake.previewReq.GetRules().GetMatch() != "any" {
		t.Errorf("preview by rules sent %+v", fake.previewReq)
	}
	if p.Count != 412 || p.WorkspaceCount != 371 || len(p.Sample) != 1 || p.Topics[0].Reach != 398 {
		t.Errorf("preview = %+v", p)
	}

	if _, err := client.PreviewAudience(t.Context(), nil, "a9"); err != nil {
		t.Fatalf("PreviewAudience by id: %v", err)
	}
	if fake.previewReq.GetAudienceId() != "a9" || fake.previewReq.GetRules() != nil {
		t.Errorf("preview by id sent %+v", fake.previewReq)
	}
}

// TestCommitImportSendsALargeFile proves a 10 MiB CSV fits through the
// client's message limit, which gRPC's 4 MiB default would refuse.
func TestCommitImportSendsALargeFile(t *testing.T) {
	fake := &fakeServer{}
	client := newClient(t, fake)

	csv := bytes.Repeat([]byte("a"), MaxCSVBytes)
	res, err := client.CommitImport(t.Context(), csv, ImportCommit{
		Mapping:     ImportMapping{EmailColumn: 0, NameColumn: -1},
		Consent:     Consent{Method: "event", Statement: "Signed up at the stand"},
		Topics:      []string{"product_updates"},
		NewListName: "Web Summit 2026 leads",
	}, "ops@ogen.app")
	if err != nil {
		t.Fatalf("CommitImport: %v", err)
	}
	if fake.commitBytes != MaxCSVBytes {
		t.Errorf("server got %d bytes, want %d", fake.commitBytes, MaxCSVBytes)
	}
	r := fake.commitReq
	if r.GetConsent().GetMethod() != "event" || r.GetNewListName() != "Web Summit 2026 leads" || r.GetMapping().GetNameColumn() != -1 || r.GetActorEmail() != "ops@ogen.app" {
		t.Errorf("commit request = %+v", r)
	}
	if res.Created != 61 || res.ConfirmationsSent != 61 || res.ListID != "l1" {
		t.Errorf("result = %+v", res)
	}
}

// TestNilClient verifies the fail-open contract: a missing addr or token
// yields a nil client whose methods report ErrUnavailable.
func TestNilClient(t *testing.T) {
	c, err := New("", "tok")
	if err != nil || c != nil {
		t.Fatalf("New without addr = %v, %v; want nil, nil", c, err)
	}
	if _, err := c.ListContacts(t.Context(), ContactQuery{}, 0, ""); !errors.Is(err, ErrUnavailable) {
		t.Errorf("ListContacts err = %v", err)
	}
	if _, err := c.ListTopics(t.Context()); !errors.Is(err, ErrUnavailable) {
		t.Errorf("ListTopics err = %v", err)
	}
	if err := c.DeleteSuppression(t.Context(), "s1", "ops@ogen.app"); !errors.Is(err, ErrUnavailable) {
		t.Errorf("DeleteSuppression err = %v", err)
	}
	if _, err := c.PrepareImport(t.Context(), []byte("email\n")); !errors.Is(err, ErrUnavailable) {
		t.Errorf("PrepareImport err = %v", err)
	}
	if err := c.Close(); err != nil {
		t.Errorf("Close on nil = %v", err)
	}
}
