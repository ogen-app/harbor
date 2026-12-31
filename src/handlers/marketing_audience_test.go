package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/gofiber/fiber/v2"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	emailv1 "github.com/ogen-app/harbor/gen/email/v1"
	"github.com/ogen-app/harbor/src/repository/ogenmarketing"
)

// fakeMarketing is a minimal MarketingAdminService: it records the requests
// and returns a canned error when set, so the handler's mapping runs over the
// wire.
type fakeMarketing struct {
	emailv1.UnimplementedMarketingAdminServiceServer
	err        error
	listReq    *emailv1.ListContactsRequest
	countReq   *emailv1.CountContactsRequest
	weeklyReq  *emailv1.SetContactWeeklyReportRequest
	addReq     *emailv1.AddContactsToListRequest
	reviewReq  *emailv1.ReviewImportRequest
	commitReq  *emailv1.CommitImportRequest
	deletedSup string
}

func (f *fakeMarketing) ListContacts(_ context.Context, req *emailv1.ListContactsRequest) (*emailv1.ListContactsResponse, error) {
	f.listReq = req
	if f.err != nil {
		return nil, f.err
	}
	return &emailv1.ListContactsResponse{Contacts: []*emailv1.Contact{{Id: "c1", Email: "anna@example.com"}}, NextPageToken: "p2"}, nil
}

func (f *fakeMarketing) CountContacts(_ context.Context, req *emailv1.CountContactsRequest) (*emailv1.CountContactsResponse, error) {
	f.countReq = req
	return &emailv1.CountContactsResponse{Total: 1021, Topics: []*emailv1.TopicReach{{Key: "product_updates", Reach: 900}}}, nil
}

func (f *fakeMarketing) SetContactWeeklyReport(_ context.Context, req *emailv1.SetContactWeeklyReportRequest) (*emailv1.SetContactWeeklyReportResponse, error) {
	f.weeklyReq = req
	if f.err != nil {
		return nil, f.err
	}
	return &emailv1.SetContactWeeklyReportResponse{Contact: &emailv1.Contact{Id: req.GetId()}}, nil
}

func (f *fakeMarketing) AddContactsToList(_ context.Context, req *emailv1.AddContactsToListRequest) (*emailv1.AddContactsToListResponse, error) {
	f.addReq = req
	if f.err != nil {
		return nil, f.err
	}
	return &emailv1.AddContactsToListResponse{Added: int32(len(req.GetContactIds()))}, nil
}

func (f *fakeMarketing) DeleteSuppression(_ context.Context, req *emailv1.DeleteSuppressionRequest) (*emailv1.DeleteSuppressionResponse, error) {
	f.deletedSup = req.GetId() + "/" + req.GetActorEmail()
	return &emailv1.DeleteSuppressionResponse{}, f.err
}

func (f *fakeMarketing) ReviewImport(_ context.Context, req *emailv1.ReviewImportRequest) (*emailv1.ReviewImportResponse, error) {
	f.reviewReq = req
	return &emailv1.ReviewImportResponse{NewCount: 61, ExistingCount: 19, SuppressedCount: 2, InvalidCount: 5,
		Problems: []*emailv1.ImportProblem{{Row: 4, Value: "not-an-email", Reason: "invalid_email"}}}, nil
}

func (f *fakeMarketing) CommitImport(_ context.Context, req *emailv1.CommitImportRequest) (*emailv1.CommitImportResponse, error) {
	f.commitReq = req
	return &emailv1.CommitImportResponse{Created: 61, ConfirmationsSent: 61}, nil
}

func newMarketingApp(t *testing.T, fake *fakeMarketing) *fiber.App {
	t.Helper()
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	gs := grpc.NewServer(grpc.MaxRecvMsgSize(64 << 20))
	emailv1.RegisterMarketingAdminServiceServer(gs, fake)
	go func() { _ = gs.Serve(lis) }()
	t.Cleanup(gs.Stop)

	client, err := ogenmarketing.New(lis.Addr().String(), "tok")
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })

	app := fiber.New(fiber.Config{BodyLimit: 12 << 20})
	NewMarketingAudienceHandler(client, fixedOperator).Register(app, passAuth)
	return app
}

// An unconfigured client degrades every read to 200 + available:false with
// never-null lists, so each tab renders its unavailable state; writes are
// hard 503s.
func TestMarketing_Unavailable(t *testing.T) {
	app := fiber.New()
	NewMarketingAudienceHandler(nil, fixedOperator).Register(app, passAuth)

	for _, path := range []string{
		"/api/marketing/contacts", "/api/marketing/contacts/count", "/api/marketing/topics",
		"/api/marketing/suppressions", "/api/marketing/audiences",
		"/api/marketing/contacts/c1", "/api/marketing/audiences/a1",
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
		for _, key := range []string{"items", "topics"} {
			if v, ok := got[key]; ok && v == nil {
				t.Errorf("%s: %s is null, want []", path, key)
			}
		}
	}

	cases := []struct{ method, path, body string }{
		{"PUT", "/api/marketing/contacts/c1/topics", `{"topics":{"product_updates":false}}`},
		{"POST", "/api/marketing/contacts/c1/unsubscribe-all", ""},
		{"POST", "/api/marketing/lists/l1/contacts", `{"contactIds":["c1"]}`},
		{"POST", "/api/marketing/topics", `{"key":"news","name":"News"}`},
		{"DELETE", "/api/marketing/suppressions/s1", ""},
		{"POST", "/api/marketing/audiences/preview", `{"rules":{"match":"all","conditions":[]}}`},
	}
	for _, tc := range cases {
		if code, _ := doJSON(t, app, tc.method, tc.path, tc.body); code != fiber.StatusServiceUnavailable {
			t.Errorf("%s %s: status = %d, want 503", tc.method, tc.path, code)
		}
	}
}

// An Ogen that predates MarketingAdminService answers Unimplemented; that is
// the unavailable state too, not an error page.
func TestMarketing_OlderOgenIsUnavailable(t *testing.T) {
	app := newMarketingApp(t, &fakeMarketing{})

	code, body := doJSON(t, app, "GET", "/api/marketing/topics", "")
	if code != fiber.StatusOK || !strings.Contains(string(body), `"available":false`) {
		t.Errorf("topics: status = %d, body = %s; want 200 + available:false", code, body)
	}
}

// The first page carries the total and the reach per topic; the filter and
// search reach both RPCs. Later pages skip the count.
func TestMarketing_ListContactsFirstPageCounts(t *testing.T) {
	fake := &fakeMarketing{}
	app := newMarketingApp(t, fake)

	filters := url.QueryEscape(`[{"field":"tier","op":"is","values":["pro"]},{"field":"last_opened","op":"within_days","values":["30"]}]`)
	code, body := doJSON(t, app, "GET", "/api/marketing/contacts?q=anna&filters="+filters, "")
	if code != fiber.StatusOK {
		t.Fatalf("status = %d, body = %s", code, body)
	}
	var got struct {
		Available     bool `json:"available"`
		Items         []ogenmarketing.Contact
		NextPageToken string                     `json:"nextPageToken"`
		Total         *int32                     `json:"total"`
		Topics        []ogenmarketing.TopicReach `json:"topics"`
	}
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if !got.Available || len(got.Items) != 1 || got.NextPageToken != "p2" || got.Total == nil || *got.Total != 1021 || len(got.Topics) != 1 {
		t.Errorf("response = %s", body)
	}
	if len(fake.listReq.GetConditions()) != 2 || fake.listReq.GetQuery() != "anna" || len(fake.countReq.GetConditions()) != 2 {
		t.Errorf("list = %+v, count = %+v", fake.listReq, fake.countReq)
	}

	fake.countReq = nil
	_, body = doJSON(t, app, "GET", "/api/marketing/contacts?pageToken=p2", "")
	if fake.countReq != nil || strings.Contains(string(body), `"total"`) {
		t.Errorf("a later page counted again: %s", body)
	}

	if code, _ := doJSON(t, app, "GET", "/api/marketing/contacts?filters=not-json", ""); code != fiber.StatusBadRequest {
		t.Errorf("malformed filters: status = %d, want 400", code)
	}
}

// gRPC codes map to the HTTP statuses the UI shows inline.
func TestMarketing_ErrorMapping(t *testing.T) {
	cases := []struct {
		err  error
		want int
	}{
		{status.Error(codes.InvalidArgument, "unknown field \"x\""), fiber.StatusBadRequest},
		{status.Error(codes.NotFound, "contact not found"), fiber.StatusNotFound},
		{status.Error(codes.FailedPrecondition, "members can only be changed on a static list"), fiber.StatusConflict},
		{status.Error(codes.AlreadyExists, "a topic with that key exists"), fiber.StatusConflict},
		{status.Error(codes.Unauthenticated, "bad token"), fiber.StatusBadGateway},
		{status.Error(codes.Internal, "boom"), fiber.StatusBadGateway},
		{status.Error(codes.Unavailable, "down"), fiber.StatusServiceUnavailable},
	}
	for _, tc := range cases {
		app := newMarketingApp(t, &fakeMarketing{err: tc.err})
		code, body := doJSON(t, app, "POST", "/api/marketing/lists/l1/contacts", `{"contactIds":["c1"]}`)
		if code != tc.want {
			t.Errorf("%v: status = %d, want %d (body %s)", tc.err, code, tc.want, body)
		}
		if tc.want == fiber.StatusConflict && !strings.Contains(string(body), status.Convert(tc.err).Message()) {
			t.Errorf("%v: body = %s, want Ogen's message", tc.err, body)
		}
	}
}

// Writes carry the session operator; requests Harbor can tell are malformed
// never reach Ogen.
func TestMarketing_WritesCarryTheOperator(t *testing.T) {
	fake := &fakeMarketing{}
	app := newMarketingApp(t, fake)

	if code, _ := doJSON(t, app, "PUT", "/api/marketing/contacts/c1/weekly-report", `{"on":true}`); code != fiber.StatusUnprocessableEntity {
		t.Errorf("missing tenantId: status = %d, want 422", code)
	}
	if code, _ := doJSON(t, app, "POST", "/api/marketing/lists/l1/contacts", `{"contactIds":[]}`); code != fiber.StatusUnprocessableEntity {
		t.Errorf("no contacts: status = %d, want 422", code)
	}
	if fake.weeklyReq != nil || fake.addReq != nil {
		t.Fatal("an invalid request reached Ogen")
	}

	if code, body := doJSON(t, app, "PUT", "/api/marketing/contacts/c1/weekly-report", `{"tenantId":"t1","on":false}`); code != fiber.StatusOK {
		t.Fatalf("weekly report: status = %d, body = %s", code, body)
	}
	if r := fake.weeklyReq; r.GetId() != "c1" || r.GetTenantId() != "t1" || r.GetOn() || r.GetActorEmail() != "op@getogen.com" {
		t.Errorf("weekly report request = %+v", r)
	}

	code, body := doJSON(t, app, "POST", "/api/marketing/lists/l1/contacts", `{"contactIds":["c1","c2"]}`)
	if code != fiber.StatusOK || !strings.Contains(string(body), `"added":2`) {
		t.Errorf("add to list: status = %d, body = %s", code, body)
	}
	if fake.addReq.GetAudienceId() != "l1" || fake.addReq.GetActorEmail() != "op@getogen.com" {
		t.Errorf("add request = %+v", fake.addReq)
	}

	if code, _ := doJSON(t, app, "DELETE", "/api/marketing/suppressions/s1", ""); code != fiber.StatusNoContent {
		t.Errorf("delete suppression: status = %d, want 204", code)
	}
	if fake.deletedSup != "s1/op@getogen.com" {
		t.Errorf("deleted = %q", fake.deletedSup)
	}
}

// The import endpoints read the uploaded file and options, send the bytes on,
// and refuse a missing or oversized file before calling Ogen.
func TestMarketing_Import(t *testing.T) {
	fake := &fakeMarketing{}
	app := newMarketingApp(t, fake)

	send := func(path string, csv []byte, options string) (int, string) {
		t.Helper()
		var buf bytes.Buffer
		w := multipart.NewWriter(&buf)
		if csv != nil {
			fw, err := w.CreateFormFile("file", "leads.csv")
			if err != nil {
				t.Fatal(err)
			}
			_, _ = fw.Write(csv)
		}
		if options != "" {
			_ = w.WriteField("options", options)
		}
		_ = w.Close()
		req := httptest.NewRequest("POST", path, &buf)
		req.Header.Set("Content-Type", w.FormDataContentType())
		resp, err := app.Test(req, 10000)
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		body, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(body)
	}

	csv := []byte("email,name\nanna@example.com,Anna\nnot-an-email,X\n")
	code, body := send("/api/marketing/imports/review", csv, `{"mapping":{"emailColumn":0,"nameColumn":1}}`)
	if code != fiber.StatusOK || !strings.Contains(body, `"newCount":61`) || !strings.Contains(body, `"reason":"invalid_email"`) {
		t.Errorf("review: status = %d, body = %s", code, body)
	}
	if !bytes.Equal(fake.reviewReq.GetCsv(), csv) || fake.reviewReq.GetMapping().GetNameColumn() != 1 {
		t.Errorf("review request = %+v", fake.reviewReq)
	}

	opts := `{"mapping":{"emailColumn":0,"nameColumn":-1},"consent":{"method":"event","statement":"At the stand"},"topics":["product_updates"],"newListName":"Leads"}`
	if code, body := send("/api/marketing/imports/commit", csv, opts); code != fiber.StatusOK {
		t.Fatalf("commit: status = %d, body = %s", code, body)
	}
	r := fake.commitReq
	if r.GetActorEmail() != "op@getogen.com" || r.GetConsent().GetStatement() != "At the stand" || r.GetNewListName() != "Leads" || r.GetSkipConfirmation() {
		t.Errorf("commit request = %+v", r)
	}

	if code, _ := send("/api/marketing/imports/prepare", nil, ""); code != fiber.StatusBadRequest {
		t.Errorf("no file: status = %d, want 400", code)
	}
	if code, _ := send("/api/marketing/imports/review", csv, ""); code != fiber.StatusBadRequest {
		t.Errorf("no options: status = %d, want 400", code)
	}
	big := bytes.Repeat([]byte("a"), ogenmarketing.MaxCSVBytes+1)
	if code, _ := send("/api/marketing/imports/prepare", big, ""); code != fiber.StatusRequestEntityTooLarge {
		t.Errorf("11 MB file: status = %d, want 413", code)
	}
}

// detailFake answers GetContact, so the detail read's success shape is
// checked: available:true beside the record's own fields.
type detailFake struct{ fakeMarketing }

func (f *detailFake) GetContact(_ context.Context, req *emailv1.GetContactRequest) (*emailv1.GetContactResponse, error) {
	return &emailv1.GetContactResponse{Contact: &emailv1.Contact{Id: req.GetId(), Email: "anna@example.com"}}, nil
}

func TestMarketing_ContactDetailShape(t *testing.T) {
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	gs := grpc.NewServer()
	emailv1.RegisterMarketingAdminServiceServer(gs, &detailFake{})
	go func() { _ = gs.Serve(lis) }()
	t.Cleanup(gs.Stop)
	client, err := ogenmarketing.New(lis.Addr().String(), "tok")
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })
	app := fiber.New()
	NewMarketingAudienceHandler(client, fixedOperator).Register(app, passAuth)

	code, body := doJSON(t, app, "GET", "/api/marketing/contacts/c9", "")
	if code != fiber.StatusOK {
		t.Fatalf("status = %d, body = %s", code, body)
	}
	var got struct {
		Available bool                  `json:"available"`
		Contact   ogenmarketing.Contact `json:"contact"`
		Lists     []any                 `json:"lists"`
	}
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if !got.Available || got.Contact.ID != "c9" || got.Lists == nil {
		t.Errorf("detail = %s", body)
	}
}
