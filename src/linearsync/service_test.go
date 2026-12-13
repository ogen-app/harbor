package linearsync

import (
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/ogen-app/harbor/src/integration/linear"
	"github.com/ogen-app/harbor/src/repository/harbor"
	"github.com/ogen-app/harbor/src/repository/ogenfeedback"
)

var serhii = Admin{Email: "serhii@ogen.app", Name: "Serhii Herasymov", Picture: "https://avatar/s"}

func issue(id, key, stateType string) linear.Issue {
	return linear.Issue{
		ID: id, Identifier: key, Title: "Issue " + key, URL: "https://linear.app/ogen/issue/" + key,
		State: linear.State{ID: "s-" + stateType, Name: strings.ToUpper(stateType[:1]) + stateType[1:], Type: stateType},
		Team:  linear.Team{ID: "t1", Key: "CON"},
	}
}

type harness struct {
	svc  *Service
	api  *fakeAPI
	ogen *fakeOgen
	repo *memRepo
}

func newHarness(items ...ogenfeedback.Summary) *harness {
	h := &harness{api: newFakeAPI(), ogen: newFakeOgen(items...), repo: newMemRepo()}
	h.svc = newService(h.api, h.ogen, h.repo, "https://harbor.test")
	return h
}

// linked links items to an issue the way an admin would.
func (h *harness) linked(t *testing.T, i linear.Issue, ids ...string) {
	t.Helper()
	h.api.set(i)
	if _, err := h.svc.Link(t.Context(), ids, i.Identifier, serhii); err != nil {
		t.Fatalf("link %s: %v", i.Identifier, err)
	}
}

// changes applies a new state of the issue as the webhook would.
func (h *harness) changes(t *testing.T, i linear.Issue) {
	t.Helper()
	h.api.set(i)
	if _, err := h.svc.Apply(t.Context(), i, "Ira"); err != nil {
		t.Fatalf("apply: %v", err)
	}
}

func TestCreateFromThreeItems(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"), item("2", "new", "cat", "bloom"), item("3", "in_review", "ann", "acme"))
	got, err := h.svc.Create(t.Context(), CreateInput{
		FeedbackIDs: []string{"1", "2", "3"}, Title: "Calendar crash", TeamID: "t1", ProjectID: "p-beta",
		LabelIDs: []string{"l-bug"}, Priority: 2, ThenBacklog: true,
	}, serhii)
	if err != nil {
		t.Fatal(err)
	}
	in := h.api.created[0]
	if in.CreateAsUser != "Serhii Herasymov" || in.DisplayIconURL != "https://avatar/s" || in.ProjectID != "p-beta" || in.Priority != 2 {
		t.Errorf("issueCreate input = %+v", in)
	}
	for _, id := range []string{"1", "2", "3"} {
		if keys := h.ogen.linkKeys(id); !slices.Equal(keys, []string{got.Identifier + ":backlog"}) {
			t.Errorf("item %s links = %v", id, keys)
		}
		if h.ogen.status(id) != "backlog" {
			t.Errorf("item %s status = %s", id, h.ogen.status(id))
		}
	}
	card := h.api.attachments[got.IssueID]
	if card.Title != "Beta feedback · 2 testers, 2 workspaces" || card.Subtitle != "Workspace acme, Workspace bloom" ||
		card.URL != "https://harbor.test/feedback?tab=all&issueKey="+got.Identifier {
		t.Errorf("card = %+v", card)
	}
	if last := h.ogen.statuses[len(h.ogen.statuses)-1]; last.actor != "admin" || last.silent {
		t.Errorf("then-backlog move = %+v, want the admin, telling testers", last)
	}
}

func TestCreateValidation(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"))
	for _, in := range []CreateInput{
		{FeedbackIDs: []string{"1"}, Title: "", TeamID: "t1"},
		{FeedbackIDs: []string{"1"}, Title: strings.Repeat("x", 256), TeamID: "t1"},
		{FeedbackIDs: []string{"1"}, Title: "x"},
		{FeedbackIDs: nil, Title: "x", TeamID: "t1"},
	} {
		var ve *ValidationError
		if _, err := h.svc.Create(t.Context(), in, serhii); !errors.As(err, &ve) {
			t.Errorf("%+v: %v", in, err)
		}
	}
}

func TestNotConnected(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"))
	h.svc.api = nil
	if _, err := h.svc.Create(t.Context(), CreateInput{FeedbackIDs: []string{"1"}, Title: "x", TeamID: "t1"}, serhii); !errors.Is(err, ErrNotConnected) {
		t.Errorf("create: %v", err)
	}
	st, _ := h.svc.Status(t.Context())
	if st.Configured || st.Connected {
		t.Errorf("status = %+v", st)
	}
	h = newHarness()
	if err := h.svc.Disconnect(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := h.svc.Teams(t.Context()); !errors.Is(err, ErrNotConnected) {
		t.Errorf("teams after disconnect: %v", err)
	}
	if st, err := h.svc.Connect(t.Context()); err != nil || !st.Connected || st.Workspace != "Ogen" {
		t.Errorf("connect = %+v, %v", st, err)
	}
}

func TestLinkByURLAndUnlink(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"), item("2", "new", "cat", "bloom"))
	i := issue("i1", "CON-12", linear.StateUnstarted)
	h.api.set(i)
	if _, err := h.svc.Link(t.Context(), []string{"1", "2"}, "https://linear.app/ogen/issue/con-12/calendar-crash", serhii); err != nil {
		t.Fatal(err)
	}
	if h.api.attachments["i1"].Title != "Beta feedback · 2 testers, 2 workspaces" {
		t.Errorf("card = %+v", h.api.attachments["i1"])
	}
	if err := h.svc.Unlink(t.Context(), []string{"1", "2"}, "i1", serhii); err != nil {
		t.Fatal(err)
	}
	if h.api.attachments["i1"].Title != "No beta feedback linked any more" || len(h.ogen.linkKeys("1")) != 0 {
		t.Errorf("after unlink card = %+v, links = %v", h.api.attachments["i1"], h.ogen.linkKeys("1"))
	}
	if _, err := h.svc.Link(t.Context(), []string{"1"}, "https://example.com/CON-12", serhii); err == nil {
		t.Error("a non-Linear URL was accepted")
	}
}

func TestMappingMovesForwardOnly(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"), item("2", "done", "cat", "bloom"))
	h.linked(t, issue("i1", "CON-1", linear.StateTriage), "1", "2")
	h.changes(t, issue("i1", "CON-1", linear.StateUnstarted))
	if h.ogen.status("1") != "backlog" {
		t.Fatalf("status = %s, want backlog", h.ogen.status("1"))
	}
	if c := h.ogen.statuses[len(h.ogen.statuses)-1]; !c.silent || c.actor != "linear" {
		t.Errorf("backlog move = %+v, want quiet and by Linear", c)
	}
	h.changes(t, issue("i1", "CON-1", linear.StateStarted))
	if h.ogen.status("1") != "in_development" {
		t.Fatalf("status = %s, want in_development", h.ogen.status("1"))
	}
	if c := h.ogen.statuses[len(h.ogen.statuses)-1]; c.silent {
		t.Errorf("in development move = %+v, want the tester told", c)
	}
	// Back to unstarted: never backwards.
	h.changes(t, issue("i1", "CON-1", linear.StateUnstarted))
	if h.ogen.status("1") != "in_development" {
		t.Errorf("moved back to %s", h.ogen.status("1"))
	}
	// Done is never automatic; the closed item never moves.
	h.changes(t, issue("i1", "CON-1", linear.StateCompleted))
	if h.ogen.status("1") != "in_development" || h.ogen.status("2") != "done" {
		t.Errorf("statuses after done = %s, %s", h.ogen.status("1"), h.ogen.status("2"))
	}
	rows, _ := h.svc.Issues(t.Context(), IssueFilter{State: "done_open"})
	if len(rows) != 1 || rows[0].Suggestion == nil || rows[0].Suggestion.Kind != SuggestReviewDone || !slices.Equal(rows[0].Suggestion.FeedbackIDs, []string{"1"}) {
		t.Errorf("done_open rows = %+v", rows)
	}
	if len(h.repo.events) == 0 || h.repo.events[0].Field != "state" || h.repo.events[0].ActorName != "Ira" {
		t.Errorf("events = %+v", h.repo.events)
	}
}

func TestManualOverrideBecomesASuggestion(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"))
	h.linked(t, issue("i1", "CON-1", linear.StateTriage), "1")
	// An admin sets In review by hand; Ogen then skips Linear's moves.
	if _, err := h.ogen.SetStatus(t.Context(), []string{"1"}, "in_review", "", "", true, serhii.actor()); err != nil {
		t.Fatal(err)
	}
	h.changes(t, issue("i1", "CON-1", linear.StateStarted))
	if h.ogen.status("1") != "in_review" {
		t.Fatalf("status = %s, want the admin's in_review", h.ogen.status("1"))
	}
	card, err := h.svc.Card(t.Context(), "1")
	if err != nil {
		t.Fatal(err)
	}
	s := card.Links[0].Suggestion
	if s == nil || s.Kind != SuggestMove || s.Target != "in_development" {
		t.Errorf("suggestion = %+v", s)
	}
}

func TestSuggestModeDoesntMove(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"))
	h.repo.settings.Mapping.Started = ModeSuggest
	h.linked(t, issue("i1", "CON-1", linear.StateUnstarted), "1")
	h.changes(t, issue("i1", "CON-1", linear.StateStarted))
	if h.ogen.status("1") != "new" {
		t.Errorf("status = %s; suggest mode moved it", h.ogen.status("1"))
	}
}

func TestItemFollowsTheLeastAdvancedIssue(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"))
	h.linked(t, issue("i1", "CON-1", linear.StateTriage), "1")
	h.linked(t, issue("i2", "CON-2", linear.StateBacklog), "1")
	h.changes(t, issue("i1", "CON-1", linear.StateStarted))
	if h.ogen.status("1") != "backlog" {
		t.Errorf("status = %s; CON-2 is still in backlog", h.ogen.status("1"))
	}
	// Once the other issue is done it no longer holds the item back.
	h.changes(t, issue("i2", "CON-2", linear.StateCompleted))
	h.changes(t, issue("i1", "CON-1", linear.StateStarted))
	if h.ogen.status("1") != "in_development" {
		t.Errorf("status = %s, want in_development", h.ogen.status("1"))
	}
}

func TestDuplicateMovesTheLinks(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"))
	h.linked(t, issue("i1", "CON-1", linear.StateUnstarted), "1")
	canonical := issue("i9", "CON-9", linear.StateStarted)
	h.api.set(canonical)
	dup := issue("i1", "CON-1", linear.StateCanceled)
	dup.DuplicateOf = &linear.IssueRef{ID: "i9", Identifier: "CON-9"}
	h.changes(t, dup)
	if keys := h.ogen.linkKeys("1"); !slices.Equal(keys, []string{"CON-9:started"}) {
		t.Errorf("links = %v, want the canonical issue", keys)
	}
	if h.ogen.status("1") != "in_development" {
		t.Errorf("status = %s; the item should follow CON-9", h.ogen.status("1"))
	}
	card, err := h.svc.Card(t.Context(), "1")
	if err != nil || len(card.Links) != 1 || len(card.Links[0].MovedFrom) != 1 || card.Links[0].MovedFrom[0].Identifier != "CON-1" {
		t.Errorf("card = %+v, %v", card, err)
	}
	if h.api.attachments["i1"].Title != "No beta feedback linked any more" || !strings.HasPrefix(h.api.attachments["i9"].Title, "Beta feedback · 1 tester") {
		t.Errorf("cards = %+v / %+v", h.api.attachments["i1"], h.api.attachments["i9"])
	}
}

func TestTeamMoveUpdatesTheKey(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"))
	h.linked(t, issue("i1", "CON-1", linear.StateBacklog), "1")
	moved := issue("i1", "OPS-7", linear.StateBacklog)
	moved.Team = linear.Team{ID: "t2", Key: "OPS"}
	h.changes(t, moved)
	if keys := h.ogen.linkKeys("1"); !slices.Equal(keys, []string{"OPS-7:backlog"}) {
		t.Errorf("links = %v", keys)
	}
}

func TestUnchangedSnapshotIsNotRewritten(t *testing.T) {
	h := newHarness(item("1", "backlog", "ann", "acme"))
	i := issue("i1", "CON-1", linear.StateBacklog)
	h.linked(t, i, "1")
	before := h.ogen.linkCalls
	i.Assignee = &linear.User{Name: "Ira"}
	h.changes(t, i)
	if h.ogen.linkCalls != before {
		t.Errorf("an assignee change rewrote Ogen's link snapshot")
	}
}

func TestRemovedAndRevokedAndReconcile(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"), item("2", "new", "cat", "bloom"))
	h.linked(t, issue("i1", "CON-1", linear.StateTriage), "1")
	h.linked(t, issue("i2", "CON-2", linear.StateTriage), "2")

	// The webhook was down: CON-1 started and CON-2 was deleted.
	h.api.set(issue("i1", "CON-1", linear.StateStarted))
	delete(h.api.issues, "i2")
	if err := h.svc.Reconcile(t.Context()); err != nil {
		t.Fatal(err)
	}
	if h.ogen.status("1") != "in_development" {
		t.Errorf("reconcile left item 1 at %s", h.ogen.status("1"))
	}
	if len(h.ogen.linkKeys("2")) != 0 || h.repo.issues["i2"].DeletedAt == nil {
		t.Errorf("deleted issue still linked: %v", h.ogen.linkKeys("2"))
	}
	c := h.repo.settings.Connection
	if c.LastReconcileAt == nil || c.ReconcileIssues != 2 || c.ReconcileChanges < 2 {
		t.Errorf("connection = %+v", c)
	}

	if err := h.svc.Webhook(t.Context(), linear.Webhook{Type: linear.WebhookOAuthApp, Action: linear.ActionRevoked}); err != nil {
		t.Fatal(err)
	}
	if st, _ := h.svc.Status(t.Context()); st.Connected || st.RevokedAt == nil || h.api.drops == 0 {
		t.Errorf("status after revoke = %+v", st)
	}
}

func TestWebhookIgnoresIssuesItDidntLink(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"))
	h.api.set(issue("x", "CON-77", linear.StateStarted))
	w := linear.Webhook{Type: linear.WebhookIssue, Action: linear.ActionUpdate}
	w.Data.ID = "x"
	if err := h.svc.Webhook(t.Context(), w); err != nil {
		t.Fatal(err)
	}
	if _, ok := h.repo.issues["x"]; ok {
		t.Error("an unlinked issue was stored")
	}
	if h.repo.settings.Connection.LastWebhookAt == nil {
		t.Error("lastWebhookAt not recorded")
	}
}

func TestFailedSyncIsRedoneOnRetry(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"))
	h.linked(t, issue("i1", "CON-1", linear.StateBacklog), "1")
	moved := issue("i1", "OPS-7", linear.StateStarted)
	moved.Team = linear.Team{ID: "t2", Key: "OPS"}
	h.api.set(moved)
	// Ogen is down for the snapshot write: Harbor keeps the old row.
	h.ogen.failLinks = 1
	if _, err := h.svc.Apply(t.Context(), moved, "Ira"); err == nil {
		t.Fatal("a failed Ogen write reported success")
	}
	if h.repo.issues["i1"].Identifier != "CON-1" || len(h.repo.events) != 0 {
		t.Fatalf("Harbor recorded a change Ogen never got: %+v, %d events", h.repo.issues["i1"], len(h.repo.events))
	}
	// The retry (webhook or reconcile) does every step.
	if _, err := h.svc.Apply(t.Context(), moved, "Ira"); err != nil {
		t.Fatal(err)
	}
	if keys := h.ogen.linkKeys("1"); !slices.Equal(keys, []string{"OPS-7:started"}) || h.ogen.status("1") != "in_development" {
		t.Errorf("after retry links = %v, status = %s", keys, h.ogen.status("1"))
	}
	if h.repo.issues["i1"].Identifier != "OPS-7" || len(h.repo.events) != 2 {
		t.Errorf("after retry row = %+v, events = %+v", h.repo.issues["i1"], h.repo.events)
	}
}

func TestFailedMoveAfterTheKeyChangedIsFinished(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"))
	h.linked(t, issue("i1", "CON-1", linear.StateBacklog), "1")
	moved := issue("i1", "OPS-7", linear.StateStarted)
	moved.Team = linear.Team{ID: "t2", Key: "OPS"}
	h.api.set(moved)
	// The snapshot (new key) lands, then the attachment refresh fails before
	// the move: Ogen now has OPS-7 while Harbor still has CON-1.
	h.svc.publicURL = "https://harbor.test"
	h.ogen.failLinks = 0
	failing := &failingAttachments{fakeAPI: h.api, fail: 1}
	h.svc.api = failing
	if _, err := h.svc.Apply(t.Context(), moved, ""); err == nil {
		t.Fatal("expected the attachment failure")
	}
	h.svc.api = h.api
	if _, err := h.svc.Apply(t.Context(), moved, ""); err != nil {
		t.Fatal(err)
	}
	if h.ogen.status("1") != "in_development" {
		t.Errorf("status = %s; the retry lost the items under the new key", h.ogen.status("1"))
	}
}

func TestDuplicateTransferNeverDropsBothLinks(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"))
	h.linked(t, issue("i1", "CON-1", linear.StateUnstarted), "1")
	h.api.set(issue("i9", "CON-9", linear.StateStarted))
	dup := issue("i1", "CON-1", linear.StateCanceled)
	dup.DuplicateOf = &linear.IssueRef{ID: "i9", Identifier: "CON-9"}
	h.api.set(dup)
	h.ogen.failLinks, h.ogen.failMode = 1, ogenfeedback.LinksRemove
	if _, err := h.svc.Apply(t.Context(), dup, ""); err == nil {
		t.Fatal("expected the remove to fail")
	}
	if keys := h.ogen.linkKeys("1"); len(keys) != 2 {
		t.Fatalf("links after a failed remove = %v, want both issues", keys)
	}
	if _, err := h.svc.Apply(t.Context(), dup, ""); err != nil {
		t.Fatal(err)
	}
	if keys := h.ogen.linkKeys("1"); !slices.Equal(keys, []string{"CON-9:started"}) {
		t.Errorf("after retry links = %v", keys)
	}
}

func TestEndlessPagesAreAnErrorNotATruncation(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"))
	h.ogen.endless = true
	if _, err := h.svc.Issues(t.Context(), IssueFilter{}); !errors.Is(err, ErrIncomplete) {
		t.Errorf("err = %v, want ErrIncomplete", err)
	}
}

func TestPickersStopAtDisconnect(t *testing.T) {
	h := newHarness()
	if _, err := h.svc.Teams(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := h.svc.Disconnect(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := h.svc.Teams(t.Context()); !errors.Is(err, ErrNotConnected) {
		t.Errorf("cached teams after disconnect: %v", err)
	}
}

func TestCreatePassesAStableID(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"))
	if _, err := h.svc.Create(t.Context(), CreateInput{FeedbackIDs: []string{"1"}, Title: "x", TeamID: "t1"}, serhii); err != nil {
		t.Fatal(err)
	}
	if h.api.created[0].ID == "" {
		t.Error("issueCreate had no id to make a retry safe")
	}
}

func TestDraftDescribesWithoutTesters(t *testing.T) {
	h := newHarness(item("1", "new", "ann", "acme"), item("2", "new", "cat", "bloom"))
	h.ogen.details["1"] = ogenfeedback.Feedback{
		Message: "It crashes\nevery time", Details: map[string]any{"expected": "It moves"},
		Context: map[string]any{"screen": "Calendar", "console_errors": []any{"TypeError: x"}},
	}
	h.ogen.details["2"] = ogenfeedback.Feedback{Details: map[string]any{"impact": "blocking"}}
	h.repo.settings.Defaults["bug"] = harbor.LinearDefaults{TeamID: "t1", ProjectID: "p-beta", LabelIDs: []string{"l-bug"}}
	d, err := h.svc.Draft(t.Context(), []string{"1", "2"})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"FB-1, FB-2 · 2 testers in 2 workspaces", "> It crashes", "**Expected:** It moves", "**Context:** Calendar", "TypeError: x"} {
		if !strings.Contains(d.Description, want) {
			t.Errorf("description lacks %q:\n%s", want, d.Description)
		}
	}
	if strings.Contains(d.Description, "Tester") || d.Priority != 2 || d.TeamID != "t1" || d.ProjectID != "p-beta" {
		t.Errorf("draft = %+v", d)
	}
}
