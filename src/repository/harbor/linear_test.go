package harbor

import (
	"slices"
	"testing"
	"time"
)

func TestLinearRepository(t *testing.T) {
	repo := NewLinearRepository(testDB(t))
	ctx := t.Context()

	if i, err := repo.Issue(ctx, "missing"); err != nil || i != nil {
		t.Fatalf("missing issue = %v, %v", i, err)
	}
	old := time.Now().Add(-30 * 24 * time.Hour).UTC().Truncate(time.Second)
	open := &LinearIssue{IssueID: "i1", Identifier: "CON-1", StateType: "started", StateName: "In Progress", Title: "Crash"}
	done := &LinearIssue{IssueID: "i2", Identifier: "CON-2", StateType: "completed", LinearUpdatedAt: &old}
	for _, i := range []*LinearIssue{open, done} {
		if err := repo.UpsertIssue(ctx, i); err != nil {
			t.Fatal(err)
		}
	}
	open.Identifier, open.TeamKey = "OPS-7", "OPS"
	if err := repo.UpsertIssue(ctx, open); err != nil {
		t.Fatal(err)
	}
	got, err := repo.Issue(ctx, "i1")
	if err != nil || got.Identifier != "OPS-7" || got.TeamKey != "OPS" || got.Title != "Crash" {
		t.Errorf("after update = %+v, %v", got, err)
	}

	// i2 last changed in Linear a month ago: only the open one is due, however
	// recently Harbor synced i2.
	due, err := repo.DueForReconcile(ctx, time.Now().Add(-7*24*time.Hour))
	if err != nil || !slices.Equal(due, []string{"i1"}) {
		t.Errorf("due = %v, %v", due, err)
	}
	dup := &LinearIssue{IssueID: "i3", Identifier: "CON-3", StateType: "canceled", DuplicateOfID: "i1"}
	if err := repo.UpsertIssue(ctx, dup); err != nil {
		t.Fatal(err)
	}
	if dups, err := repo.DuplicatesOf(ctx, "i1"); err != nil || len(dups) != 1 || dups[0].Identifier != "CON-3" {
		t.Errorf("duplicates = %+v, %v", dups, err)
	}
	if err := repo.MarkDeleted(ctx, "i1", time.Now()); err != nil {
		t.Fatal(err)
	}
	if due, _ := repo.DueForReconcile(ctx, time.Now().Add(time.Hour)); len(due) != 0 {
		t.Errorf("due after delete = %v", due)
	}

	if err := repo.AddEvents(ctx, []LinearIssueEvent{
		{IssueID: "i1", Field: "state", FromValue: "Todo", ToValue: "In Progress", ActorName: "Ira", At: time.Now().Add(-time.Hour)},
		{IssueID: "i1", Field: "assignee", ToValue: "Ira", At: time.Now()},
	}); err != nil {
		t.Fatal(err)
	}
	events, err := repo.Events(ctx, []string{"i1"}, 10)
	if err != nil || len(events) != 2 || events[0].Field != "assignee" {
		t.Errorf("events = %+v, %v", events, err)
	}

	st, err := repo.Settings(ctx)
	if err != nil || st.Mapping.Unstarted != "auto" || st.Mapping.Started != "auto" {
		t.Errorf("seeded settings = %+v, %v", st, err)
	}
	saved, err := repo.SaveSettings(ctx, map[string]LinearDefaults{"bug": {TeamID: "t1", ProjectID: "p1", LabelIDs: []string{"l1"}}},
		LinearMapping{Unstarted: "auto", Started: "suggest"}, "serhii@ogen.app")
	if err != nil || saved.Defaults["bug"].ProjectID != "p1" || saved.Mapping.Started != "suggest" || saved.UpdatedBy != "serhii@ogen.app" {
		t.Errorf("saved = %+v, %v", saved, err)
	}

	now := time.Now().UTC().Truncate(time.Second)
	if err := repo.PatchConnection(ctx, map[string]any{"revokedAt": now, "workspaceName": "Ogen", "reconcileIssues": 3}); err != nil {
		t.Fatal(err)
	}
	st, _ = repo.Settings(ctx)
	if st.Connection.RevokedAt == nil || !st.Connection.RevokedAt.Equal(now) || st.Connection.WorkspaceName != "Ogen" || st.Connection.ReconcileIssues != 3 {
		t.Errorf("connection = %+v", st.Connection)
	}
	if err := repo.PatchConnection(ctx, map[string]any{"revokedAt": nil}); err != nil {
		t.Fatal(err)
	}
	st, _ = repo.Settings(ctx)
	if st.Connection.RevokedAt != nil || st.Connection.WorkspaceName != "Ogen" || st.Defaults["bug"].TeamID != "t1" {
		t.Errorf("after clearing = %+v", st)
	}
}
