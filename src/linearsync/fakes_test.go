package linearsync

import (
	"context"
	"errors"
	"maps"
	"slices"
	"sort"
	"sync"
	"time"

	"github.com/ogen-app/harbor/src/integration/linear"
	"github.com/ogen-app/harbor/src/repository/harbor"
	"github.com/ogen-app/harbor/src/repository/ogenfeedback"
)

// ── Linear ───────────────────────────────────────────────────────────────────

type fakeAPI struct {
	mu          sync.Mutex
	issues      map[string]linear.Issue // by id
	created     []linear.CreateIssueInput
	attachments map[string]linear.Attachment // by issue id, the last one sent
	drops       int
	nextID      int
}

func newFakeAPI(issues ...linear.Issue) *fakeAPI {
	f := &fakeAPI{issues: map[string]linear.Issue{}, attachments: map[string]linear.Attachment{}}
	for _, i := range issues {
		f.issues[i.ID] = i
	}
	return f
}

func (f *fakeAPI) set(i linear.Issue) {
	f.mu.Lock()
	f.issues[i.ID] = i
	f.mu.Unlock()
}

func (f *fakeAPI) Organization(context.Context) (string, error) { return "Ogen", nil }
func (f *fakeAPI) Teams(context.Context) ([]linear.Team, error) {
	return []linear.Team{{ID: "t1", Key: "CON", Name: "Ogen"}}, nil
}
func (f *fakeAPI) Projects(context.Context, string) ([]linear.Project, error) { return nil, nil }
func (f *fakeAPI) Labels(context.Context, string) ([]linear.Label, error)     { return nil, nil }
func (f *fakeAPI) Users(context.Context) ([]linear.User, error)               { return nil, nil }
func (f *fakeAPI) Cycles(context.Context, string) ([]linear.Cycle, error)     { return nil, nil }

func (f *fakeAPI) SearchIssues(_ context.Context, _ string, _ linear.SearchFilter) ([]linear.Issue, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Collect(maps.Values(f.issues)), nil
}

func (f *fakeAPI) Issue(_ context.Context, idOrKey string) (linear.Issue, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, i := range f.issues {
		if i.ID == idOrKey || i.Identifier == idOrKey {
			return i, nil
		}
	}
	return linear.Issue{}, linear.ErrIssueNotFound
}

func (f *fakeAPI) IssuesByIDs(_ context.Context, ids []string) ([]linear.Issue, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []linear.Issue
	for _, id := range ids {
		if i, ok := f.issues[id]; ok {
			out = append(out, i)
		}
	}
	return out, nil
}

func (f *fakeAPI) CreateIssue(_ context.Context, in linear.CreateIssueInput) (linear.Issue, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.created = append(f.created, in)
	f.nextID++
	i := linear.Issue{
		ID: "new-" + string(rune('0'+f.nextID)), Identifier: "CON-90" + string(rune('0'+f.nextID)), Title: in.Title,
		URL: "https://linear.app/ogen/issue/CON-90x", State: linear.State{ID: "s-backlog", Name: "Backlog", Type: linear.StateBacklog},
		Team: linear.Team{ID: in.TeamID, Key: "CON"}, Priority: in.Priority,
	}
	f.issues[i.ID] = i
	return i, nil
}

func (f *fakeAPI) UpsertAttachment(_ context.Context, a linear.Attachment) error {
	f.mu.Lock()
	f.attachments[a.IssueID] = a
	f.mu.Unlock()
	return nil
}

func (f *fakeAPI) DropToken() { f.drops++ }

// failingAttachments fails the next fail attachment writes.
type failingAttachments struct {
	*fakeAPI
	fail int
}

func (f *failingAttachments) UpsertAttachment(ctx context.Context, a linear.Attachment) error {
	if f.fail > 0 {
		f.fail--
		return errors.New("linear down")
	}
	return f.fakeAPI.UpsertAttachment(ctx, a)
}

// ── Ogen ─────────────────────────────────────────────────────────────────────

type statusCall struct {
	ids    []string
	status string
	silent bool
	actor  string
}

// fakeOgen keeps feedback items in memory with Ogen's semantics: links keyed
// by issue id, the exact-key filter, and a Linear move skipped once an admin
// set the status by hand.
type fakeOgen struct {
	mu        sync.Mutex
	items     map[string]*ogenfeedback.Summary
	adminSet  map[string]bool
	details   map[string]ogenfeedback.Feedback
	statuses  []statusCall
	linkCalls int
	// failLinks fails the next SetIssueLinks calls whose mode matches
	// (any mode when failMode is "").
	failLinks int
	failMode  ogenfeedback.LinkMode
	// endless makes List always say there's another page.
	endless bool
}

func newFakeOgen(items ...ogenfeedback.Summary) *fakeOgen {
	f := &fakeOgen{items: map[string]*ogenfeedback.Summary{}, adminSet: map[string]bool{}, details: map[string]ogenfeedback.Feedback{}}
	for _, it := range items {
		f.items[it.ID] = &it
	}
	return f
}

func item(id, status, tester, tenant string) ogenfeedback.Summary {
	return ogenfeedback.Summary{
		ID: id, DisplayID: "FB-" + id, Type: "bug", Title: "Item " + id, Status: status,
		Tester:    ogenfeedback.Tester{UserID: tester, Name: "Tester " + tester},
		Workspace: ogenfeedback.Workspace{TenantID: tenant, Name: "Workspace " + tenant},
	}
}

func (f *fakeOgen) List(_ context.Context, flt ogenfeedback.Filter, _ string, _ int32, _ string) (ogenfeedback.ListResult, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []ogenfeedback.Summary
	for _, it := range f.items {
		match := true
		if flt.IssueKey != "" {
			match = slices.ContainsFunc(it.IssueLinks, func(l ogenfeedback.IssueLink) bool { return l.Key == flt.IssueKey })
		}
		if flt.HasIssue != nil && *flt.HasIssue {
			match = match && len(it.IssueLinks) > 0
		}
		if match {
			c := *it
			c.IssueLinks = slices.Clone(it.IssueLinks)
			out = append(out, c)
		}
	}
	sort.Slice(out, func(a, b int) bool { return out[a].ID < out[b].ID })
	if f.endless {
		return ogenfeedback.ListResult{Items: out, NextPageToken: "more"}, nil
	}
	return ogenfeedback.ListResult{Items: out}, nil
}

func (f *fakeOgen) Get(_ context.Context, id string, _ int64) (ogenfeedback.Detail, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	it, ok := f.items[id]
	if !ok {
		return ogenfeedback.Detail{}, ogenfeedback.ErrUnavailable
	}
	d := f.details[id]
	d.Summary = *it
	return ogenfeedback.Detail{Feedback: d}, nil
}

func (f *fakeOgen) SetStatus(_ context.Context, ids []string, status, _, _ string, silent bool, a ogenfeedback.Actor) (ogenfeedback.BulkResult, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.statuses = append(f.statuses, statusCall{ids: slices.Clone(ids), status: status, silent: silent, actor: a.Kind})
	var r ogenfeedback.BulkResult
	for _, id := range ids {
		it := f.items[id]
		if a.Kind == "linear" && f.adminSet[id] {
			r.Skipped = append(r.Skipped, ogenfeedback.Skipped{ID: id, Reason: "skipped_manual_override"})
			continue
		}
		it.Status = status
		f.adminSet[id] = a.Kind == "admin"
		r.Updated = append(r.Updated, *it)
	}
	return r, nil
}

func (f *fakeOgen) SetIssueLinks(_ context.Context, ids []string, links []ogenfeedback.IssueLink, mode ogenfeedback.LinkMode, _ ogenfeedback.Actor) (ogenfeedback.BulkResult, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.failLinks > 0 && (f.failMode == "" || f.failMode == mode) {
		f.failLinks--
		return ogenfeedback.BulkResult{}, ogenfeedback.ErrUnavailable
	}
	f.linkCalls++
	for _, id := range ids {
		it := f.items[id]
		given := map[string]ogenfeedback.IssueLink{}
		for _, l := range links {
			given[l.IssueID] = l
		}
		var kept []ogenfeedback.IssueLink
		for _, l := range it.IssueLinks {
			_, named := given[l.IssueID]
			switch {
			case mode == ogenfeedback.LinksRemove && named:
			case mode == ogenfeedback.LinksReplace && !named:
			case mode != ogenfeedback.LinksRemove && named:
			default:
				kept = append(kept, l)
			}
		}
		if mode != ogenfeedback.LinksRemove {
			for _, l := range links {
				kept = append(kept, l)
			}
		}
		it.IssueLinks = kept
	}
	return ogenfeedback.BulkResult{}, nil
}

func (f *fakeOgen) status(id string) string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.items[id].Status
}

func (f *fakeOgen) linkKeys(id string) []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []string
	for _, l := range f.items[id].IssueLinks {
		out = append(out, l.Key+":"+l.StateType)
	}
	sort.Strings(out)
	return out
}

// ── repository ───────────────────────────────────────────────────────────────

type memRepo struct {
	mu       sync.Mutex
	issues   map[string]harbor.LinearIssue
	events   []harbor.LinearIssueEvent
	settings harbor.LinearSettings
}

func newMemRepo() *memRepo {
	return &memRepo{issues: map[string]harbor.LinearIssue{}, settings: harbor.LinearSettings{
		Defaults: map[string]harbor.LinearDefaults{}, Mapping: harbor.LinearMapping{Unstarted: ModeAuto, Started: ModeAuto},
	}}
}

func (r *memRepo) Issue(_ context.Context, id string) (*harbor.LinearIssue, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	i, ok := r.issues[id]
	if !ok {
		return nil, nil
	}
	return &i, nil
}

func (r *memRepo) Issues(_ context.Context, ids []string) ([]harbor.LinearIssue, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []harbor.LinearIssue{}
	for _, id := range ids {
		if i, ok := r.issues[id]; ok {
			out = append(out, i)
		}
	}
	return out, nil
}

func (r *memRepo) UpsertIssue(_ context.Context, i *harbor.LinearIssue) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	i.SyncedAt = time.Now()
	i.DeletedAt = nil
	r.issues[i.IssueID] = *i
	return nil
}

func (r *memRepo) MarkDeleted(_ context.Context, id string, at time.Time) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	i := r.issues[id]
	i.DeletedAt = &at
	r.issues[id] = i
	return nil
}

func (r *memRepo) AddEvents(_ context.Context, events []harbor.LinearIssueEvent) error {
	r.mu.Lock()
	r.events = append(r.events, events...)
	r.mu.Unlock()
	return nil
}

func (r *memRepo) Events(_ context.Context, ids []string, limit int) ([]harbor.LinearIssueEvent, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []harbor.LinearIssueEvent{}
	for _, e := range slices.Backward(r.events) {
		if slices.Contains(ids, e.IssueID) && len(out) < limit {
			out = append(out, e)
		}
	}
	return out, nil
}

func (r *memRepo) DuplicatesOf(_ context.Context, id string) ([]harbor.LinearIssue, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []harbor.LinearIssue{}
	for _, i := range r.issues {
		if i.DuplicateOfID == id && i.DeletedAt == nil {
			out = append(out, i)
		}
	}
	return out, nil
}

func (r *memRepo) DueForReconcile(_ context.Context, since time.Time) ([]string, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []string
	for id, i := range r.issues {
		recent := i.LinearUpdatedAt != nil && !i.LinearUpdatedAt.Before(since)
		if i.DeletedAt == nil && (i.StateType != linear.StateCompleted && i.StateType != linear.StateCanceled || recent) {
			out = append(out, id)
		}
	}
	sort.Strings(out)
	return out, nil
}

func (r *memRepo) Settings(context.Context) (harbor.LinearSettings, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.settings, nil
}

func (r *memRepo) SaveSettings(_ context.Context, d map[string]harbor.LinearDefaults, m harbor.LinearMapping, by string) (harbor.LinearSettings, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.settings.Defaults, r.settings.Mapping, r.settings.UpdatedBy = d, m, by
	return r.settings, nil
}

func (r *memRepo) PatchConnection(_ context.Context, patch map[string]any) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	c := &r.settings.Connection
	for k, v := range patch {
		t, _ := v.(time.Time)
		switch k {
		case "revokedAt":
			c.RevokedAt = ptrOrNil(v, t)
		case "disconnectedAt":
			c.DisconnectedAt = ptrOrNil(v, t)
		case "lastWebhookAt":
			c.LastWebhookAt = ptrOrNil(v, t)
		case "lastReconcileAt":
			c.LastReconcileAt = ptrOrNil(v, t)
		case "reconcileIssues":
			c.ReconcileIssues = v.(int)
		case "reconcileChanges":
			c.ReconcileChanges = v.(int)
		case "workspaceName":
			c.WorkspaceName = v.(string)
		}
	}
	return nil
}

func ptrOrNil(v any, t time.Time) *time.Time {
	if v == nil {
		return nil
	}
	return &t
}
