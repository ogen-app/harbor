package linear

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// fakeLinear serves the token endpoint and GraphQL. respond answers each
// GraphQL request; mints counts token requests.
type fakeLinear struct {
	mints   atomic.Int32
	calls   atomic.Int32
	respond func(w http.ResponseWriter, r *http.Request, call int32)
}

func newFake(t *testing.T, f *fakeLinear) *Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("POST /oauth/token", func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		if r.Form.Get("grant_type") != "client_credentials" || r.Form.Get("client_id") != "id" || r.Form.Get("client_secret") != "secret" {
			http.Error(w, "bad client", http.StatusUnauthorized)
			return
		}
		n := f.mints.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": fmt.Sprintf("tok-%d", n), "expires_in": 30 * 24 * 3600})
	})
	mux.HandleFunc("POST /graphql", func(w http.ResponseWriter, r *http.Request) {
		f.respond(w, r, f.calls.Add(1))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	c := New(Config{ClientID: "id", ClientSecret: "secret", APIURL: srv.URL + "/graphql", TokenURL: srv.URL + "/oauth/token"})
	if c == nil {
		t.Fatal("client is nil with credentials")
	}
	return c
}

func data(w http.ResponseWriter, v any) {
	_ = json.NewEncoder(w).Encode(map[string]any{"data": v})
}

func TestNewWithoutCredentialsIsNil(t *testing.T) {
	c := New(Config{ClientID: "id"})
	if c != nil {
		t.Fatal("client without a secret")
	}
	if _, err := c.Teams(t.Context()); !errors.Is(err, ErrNotConfigured) {
		t.Errorf("Teams on nil = %v", err)
	}
	c.DropToken() // safe on nil
}

func TestTokenIsMintedOnceAndSent(t *testing.T) {
	var auth atomic.Value
	f := &fakeLinear{respond: func(w http.ResponseWriter, r *http.Request, _ int32) {
		auth.Store(r.Header.Get("Authorization"))
		data(w, map[string]any{"teams": map[string]any{"nodes": []map[string]string{{"id": "t1", "key": "CON", "name": "Ogen"}}}})
	}}
	c := newFake(t, f)
	for range 3 {
		teams, err := c.Teams(t.Context())
		if err != nil || len(teams) != 1 || teams[0].Key != "CON" {
			t.Fatalf("teams = %v, %v", teams, err)
		}
	}
	if f.mints.Load() != 1 || auth.Load() != "Bearer tok-1" {
		t.Errorf("mints = %d, auth = %v", f.mints.Load(), auth.Load())
	}
}

func TestTokenNearExpiryIsReminted(t *testing.T) {
	f := &fakeLinear{respond: func(w http.ResponseWriter, _ *http.Request, _ int32) {
		data(w, map[string]any{"organization": map[string]string{"name": "Ogen"}})
	}}
	c := newFake(t, f)
	now := time.Now()
	c.now = func() time.Time { return now }
	if _, err := c.Organization(t.Context()); err != nil {
		t.Fatal(err)
	}
	// 29.5 days later less than a day is left: mint again.
	now = now.Add(29*24*time.Hour + 12*time.Hour)
	if _, err := c.Organization(t.Context()); err != nil {
		t.Fatal(err)
	}
	if f.mints.Load() != 2 {
		t.Errorf("mints = %d, want 2", f.mints.Load())
	}
}

func TestRetriesServerErrorsAndRemintsOn401(t *testing.T) {
	f := &fakeLinear{respond: func(w http.ResponseWriter, _ *http.Request, call int32) {
		switch call {
		case 1:
			w.WriteHeader(http.StatusBadGateway)
		case 2:
			w.WriteHeader(http.StatusUnauthorized)
		default:
			data(w, map[string]any{"organization": map[string]string{"name": "Ogen"}})
		}
	}}
	c := newFake(t, f)
	name, err := c.Organization(t.Context())
	if err != nil || name != "Ogen" {
		t.Fatalf("name = %q, %v", name, err)
	}
	if f.mints.Load() != 2 {
		t.Errorf("mints = %d, want a re-mint after the 401", f.mints.Load())
	}
}

func TestRateLimitHonoursRetryAfterThenGivesUp(t *testing.T) {
	f := &fakeLinear{respond: func(w http.ResponseWriter, _ *http.Request, _ int32) {
		w.Header().Set("Retry-After", "1")
		w.WriteHeader(http.StatusTooManyRequests)
	}}
	c := newFake(t, f)
	start := time.Now()
	_, err := c.Teams(t.Context())
	var rl *RateLimitedError
	if !errors.As(err, &rl) || rl.RetryAfter != time.Second {
		t.Fatalf("err = %v", err)
	}
	if f.calls.Load() != 3 || time.Since(start) < 2*time.Second {
		t.Errorf("calls = %d after %s", f.calls.Load(), time.Since(start))
	}
}

func TestGraphQLErrorsCarryLinearsMessage(t *testing.T) {
	f := &fakeLinear{respond: func(w http.ResponseWriter, _ *http.Request, _ int32) {
		_ = json.NewEncoder(w).Encode(map[string]any{"errors": []map[string]string{{"message": "Team not found"}}})
	}}
	c := newFake(t, f)
	_, err := c.CreateIssue(t.Context(), CreateIssueInput{Title: "x", TeamID: "nope"})
	var le *Error
	if !errors.As(err, &le) || le.Message != "Team not found" {
		t.Fatalf("err = %v", err)
	}
}

func TestIssueNotFoundOnlyWhenLinearSaysSo(t *testing.T) {
	msg := "Entity not found: Issue"
	f := &fakeLinear{respond: func(w http.ResponseWriter, _ *http.Request, _ int32) {
		_ = json.NewEncoder(w).Encode(map[string]any{"errors": []map[string]string{{"message": msg}}, "data": map[string]any{"issue": nil}})
	}}
	c := newFake(t, f)
	if _, err := c.Issue(t.Context(), "CON-404"); !errors.Is(err, ErrIssueNotFound) {
		t.Errorf("missing issue: %v", err)
	}
	msg = "Forbidden: the app can't read this team"
	_, err := c.Issue(t.Context(), "CON-1")
	var le *Error
	if errors.Is(err, ErrIssueNotFound) || !errors.As(err, &le) {
		t.Errorf("access error read as %v; it must not look like a deletion", err)
	}
}

func TestRetriedCreateFindsTheIssueItMade(t *testing.T) {
	made := map[string]bool{}
	f := &fakeLinear{respond: func(w http.ResponseWriter, r *http.Request, call int32) {
		var body struct {
			Query     string         `json:"query"`
			Variables map[string]any `json:"variables"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		switch {
		case strings.Contains(body.Query, "issueCreate"):
			id := body.Variables["input"].(map[string]any)["id"].(string)
			if made[id] {
				_ = json.NewEncoder(w).Encode(map[string]any{"errors": []map[string]string{{"message": "duplicate key"}}})
				return
			}
			made[id] = true
			// The issue is made, but the answer is lost.
			w.WriteHeader(http.StatusBadGateway)
		default:
			data(w, map[string]any{"issue": map[string]any{"id": body.Variables["id"], "identifier": "CON-5", "state": map[string]string{"type": "backlog"}}})
		}
	}}
	c := newFake(t, f)
	issue, err := c.CreateIssue(t.Context(), CreateIssueInput{ID: "fixed-id", Title: "x", TeamID: "t1"})
	if err != nil || issue.ID != "fixed-id" || issue.Identifier != "CON-5" {
		t.Fatalf("issue = %+v, %v", issue, err)
	}
	if len(made) != 1 {
		t.Errorf("issues made = %d, want 1", len(made))
	}
}

func TestCreateIssueSendsTheAppIdentity(t *testing.T) {
	var got map[string]any
	f := &fakeLinear{respond: func(w http.ResponseWriter, r *http.Request, _ int32) {
		var body struct {
			Variables map[string]any `json:"variables"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		got = body.Variables["input"].(map[string]any)
		data(w, map[string]any{"issueCreate": map[string]any{"success": true, "issue": map[string]any{
			"id": "i1", "identifier": "CON-900", "title": "Crash", "state": map[string]string{"type": "backlog", "name": "Backlog"},
			"team": map[string]string{"id": "t1", "key": "CON"}, "cycle": map[string]any{"number": 12},
		}}})
	}}
	c := newFake(t, f)
	issue, err := c.CreateIssue(t.Context(), CreateIssueInput{Title: "Crash", TeamID: "t1", CreateAsUser: "Serhii", DisplayIconURL: "https://avatar"})
	if err != nil {
		t.Fatal(err)
	}
	if got["createAsUser"] != "Serhii" || got["displayIconUrl"] != "https://avatar" || got["teamId"] != "t1" {
		t.Errorf("input = %v", got)
	}
	if issue.Identifier != "CON-900" || issue.Cycle.Label() != "Cycle 12" {
		t.Errorf("issue = %+v", issue)
	}
}

func TestIssuesByIDsBatchesOfFifty(t *testing.T) {
	f := &fakeLinear{respond: func(w http.ResponseWriter, r *http.Request, _ int32) {
		var body struct {
			Variables struct {
				IDs []string `json:"ids"`
			} `json:"variables"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		nodes := []map[string]string{}
		for _, id := range body.Variables.IDs {
			nodes = append(nodes, map[string]string{"id": id, "identifier": "K-" + id})
		}
		data(w, map[string]any{"issues": map[string]any{"nodes": nodes}})
	}}
	c := newFake(t, f)
	ids := make([]string, 120)
	for i := range ids {
		ids[i] = fmt.Sprint(i)
	}
	got, err := c.IssuesByIDs(t.Context(), ids)
	if err != nil || len(got) != 120 || f.calls.Load() != 3 {
		t.Errorf("got %d issues in %d calls, %v", len(got), f.calls.Load(), err)
	}
}

func TestParseWebhook(t *testing.T) {
	now := time.UnixMilli(1_800_000_000_000)
	body := []byte(fmt.Sprintf(`{"action":"update","type":"Issue","data":{"id":"i1","identifier":"CON-1"},"actor":{"name":"Ira"},"webhookTimestamp":%d}`, now.UnixMilli()-5000))
	w, err := ParseWebhook("whsec", body, Sign("whsec", body), now)
	if err != nil || w.Data.ID != "i1" || w.ActorName() != "Ira" || w.Action != ActionUpdate {
		t.Fatalf("webhook = %+v, %v", w, err)
	}
	if _, err := ParseWebhook("whsec", body, Sign("other", body), now); !errors.Is(err, ErrBadSignature) {
		t.Errorf("wrong secret: %v", err)
	}
	if _, err := ParseWebhook("whsec", body, strings.ToUpper(Sign("whsec", body)), now); err != nil {
		t.Errorf("upper-case hex: %v", err)
	}
	if _, err := ParseWebhook("whsec", body, Sign("whsec", body), now.Add(2*time.Minute)); !errors.Is(err, ErrStale) {
		t.Errorf("stale: %v", err)
	}
}
