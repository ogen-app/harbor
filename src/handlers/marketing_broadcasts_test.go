package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net"
	"net/http/httptest"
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

// fakeBroadcasts answers the broadcast RPCs: it records the requests and
// returns a canned error when set.
type fakeBroadcasts struct {
	emailv1.UnimplementedMarketingAdminServiceServer
	err         error
	updateReq   *emailv1.UpdateBroadcastRequest
	previewReq  *emailv1.RenderBroadcastPreviewRequest
	scheduleReq *emailv1.ScheduleBroadcastRequest
	testReq     *emailv1.SendBroadcastTestRequest
	uploadReq   *emailv1.UploadEmailImageRequest
	sentReq     *emailv1.ListSentEmailsRequest
}

const savedDoc = `[{"id":"h1","type":"heading","props":{"level":1},"content":[{"type":"text","text":"What’s new","styles":{}}],"children":[]}]`

func draft(id string) *emailv1.Broadcast {
	return &emailv1.Broadcast{
		Id: id, Name: "What’s new in Ogen · December", Status: "draft", Topic: "product_updates",
		ContentJson: savedDoc, ContentVersion: 1, CreatedAt: timestamppb.New(time.Unix(1000, 0)),
		Totals: &emailv1.BroadcastTotals{Sent: 3},
	}
}

func (f *fakeBroadcasts) ListBroadcasts(context.Context, *emailv1.ListBroadcastsRequest) (*emailv1.ListBroadcastsResponse, error) {
	if f.err != nil {
		return nil, f.err
	}
	return &emailv1.ListBroadcastsResponse{Broadcasts: []*emailv1.Broadcast{draft("b1")}}, nil
}

func (f *fakeBroadcasts) GetBroadcast(_ context.Context, req *emailv1.GetBroadcastRequest) (*emailv1.GetBroadcastResponse, error) {
	return &emailv1.GetBroadcastResponse{Broadcast: draft(req.GetId())}, f.err
}

func (f *fakeBroadcasts) UpdateBroadcast(_ context.Context, req *emailv1.UpdateBroadcastRequest) (*emailv1.UpdateBroadcastResponse, error) {
	f.updateReq = req
	if f.err != nil {
		return nil, f.err
	}
	b := draft(req.GetId())
	b.ContentJson = req.GetContentJson()
	return &emailv1.UpdateBroadcastResponse{Broadcast: b}, nil
}

func (f *fakeBroadcasts) RenderBroadcastPreview(_ context.Context, req *emailv1.RenderBroadcastPreviewRequest) (*emailv1.RenderBroadcastPreviewResponse, error) {
	f.previewReq = req
	if f.err != nil {
		return nil, f.err
	}
	return &emailv1.RenderBroadcastPreviewResponse{Subject: "Hi", Html: "<p>Hi Anna</p>", Text: "Hi Anna", SizeBytes: 14}, nil
}

func (f *fakeBroadcasts) ReviewBroadcast(context.Context, *emailv1.ReviewBroadcastRequest) (*emailv1.ReviewBroadcastResponse, error) {
	if f.err != nil {
		return nil, f.err
	}
	return &emailv1.ReviewBroadcastResponse{
		Checks:    []*emailv1.BroadcastCheck{{Key: "audience", Level: "ok", Message: "1,102 will get it"}},
		Reach:     &emailv1.BroadcastReach{Total: 1284, Reachable: 1102, TopicOff: 168, Suppressed: 14},
		SizeBytes: 62_000,
	}, nil
}

func (f *fakeBroadcasts) ScheduleBroadcast(_ context.Context, req *emailv1.ScheduleBroadcastRequest) (*emailv1.ScheduleBroadcastResponse, error) {
	f.scheduleReq = req
	if f.err != nil {
		return nil, f.err
	}
	b := draft(req.GetId())
	b.Status = "scheduled"
	return &emailv1.ScheduleBroadcastResponse{Broadcast: b, Checks: []*emailv1.BroadcastCheck{{Key: "image_alt", Level: "warning", BlockId: "img"}}}, nil
}

func (f *fakeBroadcasts) SendBroadcastTest(_ context.Context, req *emailv1.SendBroadcastTestRequest) (*emailv1.SendBroadcastTestResponse, error) {
	f.testReq = req
	return &emailv1.SendBroadcastTestResponse{Queued: int32(len(req.GetEmails()))}, f.err
}

func (f *fakeBroadcasts) UploadEmailImage(_ context.Context, req *emailv1.UploadEmailImageRequest) (*emailv1.UploadEmailImageResponse, error) {
	f.uploadReq = req
	return &emailv1.UploadEmailImageResponse{Image: &emailv1.EmailImage{Id: "i1", Url: "https://img.getogen.com/email/abc.png"}}, f.err
}

func (f *fakeBroadcasts) GetBroadcastReport(_ context.Context, req *emailv1.GetBroadcastReportRequest) (*emailv1.GetBroadcastReportResponse, error) {
	return &emailv1.GetBroadcastReportResponse{
		Broadcast: draft(req.GetId()),
		Funnel:    &emailv1.BroadcastFunnel{Sent: 1063, Delivered: 1056, OpenRate: 0.51},
	}, f.err
}

func (f *fakeBroadcasts) ListSentEmails(_ context.Context, req *emailv1.ListSentEmailsRequest) (*emailv1.ListSentEmailsResponse, error) {
	f.sentReq = req
	return &emailv1.ListSentEmailsResponse{Emails: []*emailv1.SentEmail{{
		Email:  &emailv1.EmailSummary{Id: "e1", ToEmail: "anna@example.com", Status: "opened", CreatedAt: timestamppb.New(time.Unix(2000, 0))},
		Source: "broadcast", BroadcastName: "November", ContactName: "Anna",
	}}}, f.err
}

func newBroadcastsApp(t *testing.T, fake *fakeBroadcasts) *fiber.App {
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
	NewMarketingBroadcastsHandler(client, fixedOperator).Register(app, passAuth)
	return app
}

// With no client every read answers available:false with never-null lists,
// so each page shows its unavailable state; writes are hard 503s.
func TestBroadcasts_Unavailable(t *testing.T) {
	app := fiber.New()
	NewMarketingBroadcastsHandler(nil, fixedOperator).Register(app, passAuth)

	for _, path := range []string{
		"/api/marketing/broadcasts", "/api/marketing/broadcasts/b1", "/api/marketing/broadcasts/b1/review", "/api/marketing/broadcasts/b1/report",
		"/api/marketing/broadcasts/b1/recipients", "/api/marketing/releases", "/api/marketing/images",
		"/api/marketing/saved-blocks", "/api/marketing/sent", "/api/marketing/sent/e1",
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
		{"POST", "/api/marketing/broadcasts", `{"name":"x"}`},
		{"PUT", "/api/marketing/broadcasts/b1", `{"name":"x","content":[]}`},
		{"POST", "/api/marketing/broadcasts/preview", `{"id":"b1"}`},
		{"POST", "/api/marketing/broadcasts/b1/schedule", `{}`},
		{"POST", "/api/marketing/broadcasts/b1/cancel", ""},
		{"POST", "/api/marketing/broadcasts/from-release", `{"number":9}`},
	} {
		if code, _ := doJSON(t, app, tc.method, tc.path, tc.body); code != fiber.StatusServiceUnavailable {
			t.Errorf("%s %s: status = %d, want 503", tc.method, tc.path, code)
		}
	}
}

// The document travels as JSON both ways: the UI sends an array and gets one
// back, Ogen gets and gives a string. List rows leave it out.
func TestBroadcasts_ContentIsJSON(t *testing.T) {
	fake := &fakeBroadcasts{}
	app := newBroadcastsApp(t, fake)

	doc := `[{"id":"b","type":"button","props":{"label":"Open Ogen","href":"https://app.getogen.com"}}]`
	code, body := doJSON(t, app, "PUT", "/api/marketing/broadcasts/b1", `{"name":"Dec","subject":"Hi","content":`+doc+`}`)
	if code != fiber.StatusOK {
		t.Fatalf("PUT: status = %d, body = %s", code, body)
	}
	if fake.updateReq.GetContentJson() != doc || fake.updateReq.GetActorEmail() != "op@getogen.com" || fake.updateReq.GetSubject() != "Hi" {
		t.Errorf("update request = %+v", fake.updateReq)
	}
	var got struct {
		Content []map[string]any `json:"content"`
	}
	if err := json.Unmarshal(body, &got); err != nil || len(got.Content) != 1 || got.Content[0]["type"] != "button" {
		t.Errorf("PUT answer content = %+v (%v)", got.Content, err)
	}

	// No content saves an empty document rather than an empty string.
	if code, _ := doJSON(t, app, "PUT", "/api/marketing/broadcasts/b1", `{"name":"Dec"}`); code != fiber.StatusOK || fake.updateReq.GetContentJson() != "[]" {
		t.Errorf("no content: status = %d, content_json = %q", code, fake.updateReq.GetContentJson())
	}

	fake.updateReq = nil
	if code, _ := doJSON(t, app, "PUT", "/api/marketing/broadcasts/b1", `{"name":"Dec","content":{"type":"paragraph"}}`); code != fiber.StatusBadRequest || fake.updateReq != nil {
		t.Errorf("object content: status = %d, sent = %v; want 400 without calling Ogen", code, fake.updateReq != nil)
	}

	_, body = doJSON(t, app, "GET", "/api/marketing/broadcasts/b1", "")
	if !strings.Contains(string(body), `"available":true`) || !strings.Contains(string(body), `"content":[{"id":"h1"`) {
		t.Errorf("GET body = %s", body)
	}
	_, body = doJSON(t, app, "GET", "/api/marketing/broadcasts", "")
	if strings.Contains(string(body), `"content"`) || !strings.Contains(string(body), `"totals":{"sent":3`) {
		t.Errorf("list body = %s", body)
	}
}

// A preview lays only the fields it was given over the saved broadcast: an
// absent field stays unset, an empty one is sent as empty.
func TestBroadcasts_PreviewOverrides(t *testing.T) {
	fake := &fakeBroadcasts{}
	app := newBroadcastsApp(t, fake)

	code, body := doJSON(t, app, "POST", "/api/marketing/broadcasts/preview", `{"id":"b1","previewText":"","contactId":"c1"}`)
	if code != fiber.StatusOK || !strings.Contains(string(body), `"sizeBytes":14`) {
		t.Fatalf("status = %d, body = %s", code, body)
	}
	r := fake.previewReq
	if r.PreviewText == nil || r.GetPreviewText() != "" || r.Subject != nil || r.ContentJson != nil || r.Topic != nil || r.GetContactId() != "c1" {
		t.Errorf("preview request = %+v", r)
	}

	doJSON(t, app, "POST", "/api/marketing/broadcasts/preview", `{"id":"b1","content":`+savedDoc+`}`)
	if fake.previewReq.GetContentJson() != savedDoc {
		t.Errorf("content_json = %q", fake.previewReq.GetContentJson())
	}

	fake.err = status.Error(codes.InvalidArgument, "marketing: invalid broadcast input: block video (v1): this block type can't be sent by email")
	code, body = doJSON(t, app, "POST", "/api/marketing/broadcasts/preview", `{"id":"b1"}`)
	if code != fiber.StatusBadRequest || !strings.Contains(string(body), "block video (v1)") {
		t.Errorf("invalid block: status = %d, body = %s", code, body)
	}
}

func TestBroadcasts_Schedule(t *testing.T) {
	fake := &fakeBroadcasts{}
	app := newBroadcastsApp(t, fake)

	code, body := doJSON(t, app, "POST", "/api/marketing/broadcasts/b1/schedule", `{"sendAt":"2027-01-06T08:00:00Z"}`)
	if code != fiber.StatusOK || !strings.Contains(string(body), `"status":"scheduled"`) || !strings.Contains(string(body), `"blockId":"img"`) {
		t.Fatalf("status = %d, body = %s", code, body)
	}
	if got := fake.scheduleReq.GetSendAt().AsTime(); !got.Equal(time.Date(2027, 1, 6, 8, 0, 0, 0, time.UTC)) || fake.scheduleReq.GetActorEmail() != "op@getogen.com" {
		t.Errorf("schedule request = %+v", fake.scheduleReq)
	}

	// No body, or a null sendAt, is send now.
	for _, b := range []string{"", `{"sendAt":null}`} {
		if code, _ := doJSON(t, app, "POST", "/api/marketing/broadcasts/b1/schedule", b); code != fiber.StatusOK || fake.scheduleReq.SendAt != nil {
			t.Errorf("body %q: status = %d, send_at = %v", b, code, fake.scheduleReq.GetSendAt())
		}
	}

	fake.err = status.Error(codes.FailedPrecondition, "Nobody in Everyone would get it.")
	code, body = doJSON(t, app, "POST", "/api/marketing/broadcasts/b1/schedule", `{}`)
	if code != fiber.StatusConflict || !strings.Contains(string(body), "Nobody in Everyone") {
		t.Errorf("failed check: status = %d, body = %s", code, body)
	}
}

func TestBroadcasts_SendTest(t *testing.T) {
	fake := &fakeBroadcasts{}
	app := newBroadcastsApp(t, fake)

	code, body := doJSON(t, app, "POST", "/api/marketing/broadcasts/b1/test", `{"emails":[" op@getogen.com ",""],"contactId":"c1"}`)
	if code != fiber.StatusOK || !strings.Contains(string(body), `"queued":1`) {
		t.Fatalf("status = %d, body = %s", code, body)
	}
	if got := fake.testReq.GetEmails(); len(got) != 1 || got[0] != "op@getogen.com" || fake.testReq.GetContactId() != "c1" {
		t.Errorf("test request = %+v", fake.testReq)
	}
	if code, _ := doJSON(t, app, "POST", "/api/marketing/broadcasts/b1/test", `{"emails":[]}`); code != fiber.StatusUnprocessableEntity {
		t.Errorf("no address: status = %d, want 422", code)
	}
	if code, _ := doJSON(t, app, "POST", "/api/marketing/broadcasts/b1/test", `{"emails":["a@x.co","b@x.co","c@x.co","d@x.co","e@x.co","f@x.co"]}`); code != fiber.StatusUnprocessableEntity {
		t.Errorf("six addresses: status = %d, want 422", code)
	}
}

func TestBroadcasts_UploadImage(t *testing.T) {
	fake := &fakeBroadcasts{}
	app := newBroadcastsApp(t, fake)

	send := func(data []byte, alt string) (int, string) {
		t.Helper()
		var buf bytes.Buffer
		w := multipart.NewWriter(&buf)
		if data != nil {
			fw, err := w.CreateFormFile("file", "sets.png")
			if err != nil {
				t.Fatal(err)
			}
			_, _ = fw.Write(data)
		}
		if alt != "" {
			_ = w.WriteField("alt", alt)
		}
		_ = w.Close()
		req := httptest.NewRequest("POST", "/api/marketing/images", &buf)
		req.Header.Set("Content-Type", w.FormDataContentType())
		resp, err := app.Test(req, 10000)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(body)
	}

	png := []byte("\x89PNG\r\n\x1a\nrest")
	code, body := send(png, "Three platform versions")
	if code != fiber.StatusCreated || !strings.Contains(body, `"url":"https://img.getogen.com/email/abc.png"`) {
		t.Fatalf("status = %d, body = %s", code, body)
	}
	r := fake.uploadReq
	if !bytes.Equal(r.GetData(), png) || r.GetFilename() != "sets.png" || r.GetAlt() != "Three platform versions" || r.GetActorEmail() != "op@getogen.com" {
		t.Errorf("upload request = %+v", r)
	}
	if code, _ := send(nil, ""); code != fiber.StatusBadRequest {
		t.Errorf("no file: status = %d, want 400", code)
	}
	if code, _ := send(bytes.Repeat([]byte("a"), ogenmarketing.MaxImageBytes+1), ""); code != fiber.StatusRequestEntityTooLarge {
		t.Errorf("over 5 MB: status = %d, want 413", code)
	}
}

func TestBroadcasts_SentLogFilters(t *testing.T) {
	fake := &fakeBroadcasts{}
	app := newBroadcastsApp(t, fake)

	code, body := doJSON(t, app, "GET", "/api/marketing/sent?source=broadcast&broadcast=b1&topic=product_updates&status=opened,clicked&from=2026-12-01T00:00:00Z&recipient=anna", "")
	if code != fiber.StatusOK || !strings.Contains(string(body), `"toEmail":"anna@example.com"`) || !strings.Contains(string(body), `"broadcastName":"November"`) {
		t.Fatalf("status = %d, body = %s", code, body)
	}
	r := fake.sentReq
	if r.GetSource() != "broadcast" || r.GetBroadcastId() != "b1" || r.GetTopic() != "product_updates" ||
		len(r.GetStatus()) != 2 || r.GetRecipient() != "anna" || r.GetFrom() == nil || r.GetTo() != nil {
		t.Errorf("sent request = %+v", r)
	}
	if code, _ := doJSON(t, app, "GET", "/api/marketing/sent?from=yesterday", ""); code != fiber.StatusUnprocessableEntity {
		t.Errorf("bad from: status = %d, want 422", code)
	}
}

// The review is a read: an answer carries the checks and reach beside
// available, and an Ogen that can't be reached is the soft unavailable state.
func TestBroadcasts_Review(t *testing.T) {
	fake := &fakeBroadcasts{}
	app := newBroadcastsApp(t, fake)

	code, body := doJSON(t, app, "GET", "/api/marketing/broadcasts/b1/review", "")
	if code != fiber.StatusOK || !strings.Contains(string(body), `"available":true`) ||
		!strings.Contains(string(body), `"reachable":1102`) || !strings.Contains(string(body), `"key":"audience"`) {
		t.Fatalf("status = %d, body = %s", code, body)
	}

	fake.err = status.Error(codes.Unavailable, "down")
	code, body = doJSON(t, app, "GET", "/api/marketing/broadcasts/b1/review", "")
	if code != fiber.StatusOK || !strings.Contains(string(body), `"available":false`) {
		t.Errorf("unreachable: status = %d, body = %s", code, body)
	}
}

// A report with no earlier broadcast on the topic answers previous:null and
// never-null lists.
func TestBroadcasts_ReportShape(t *testing.T) {
	app := newBroadcastsApp(t, &fakeBroadcasts{})

	code, body := doJSON(t, app, "GET", "/api/marketing/broadcasts/b1/report", "")
	if code != fiber.StatusOK {
		t.Fatalf("status = %d, body = %s", code, body)
	}
	var got map[string]any
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatal(err)
	}
	if got["available"] != true || got["previous"] != nil {
		t.Errorf("available = %v, previous = %v", got["available"], got["previous"])
	}
	for _, key := range []string{"opens", "links", "tiers"} {
		if v, ok := got[key].([]any); !ok || v == nil {
			t.Errorf("%s = %v, want []", key, got[key])
		}
	}
	if f, _ := got["funnel"].(map[string]any); f["sent"] != float64(1063) {
		t.Errorf("funnel = %v", got["funnel"])
	}
}
