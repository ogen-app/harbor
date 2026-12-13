package linearsync

import (
	"cmp"
	"context"
	"slices"
	"time"

	"github.com/ogen-app/harbor/src/integration/linear"
	"github.com/ogen-app/harbor/src/repository/harbor"
	"github.com/ogen-app/harbor/src/repository/ogenfeedback"
)

// Suggestion kinds.
const (
	SuggestReviewDone = "review_done" // the issue is done; are the items live for testers?
	SuggestCanceled   = "canceled"    // the issue was canceled; decide on the items
	SuggestMove       = "move"        // move items to the issue's status
)

// Suggestion is a decision Harbor leaves to an admin, computed on read.
type Suggestion struct {
	Kind        string   `json:"kind"`
	Target      string   `json:"target,omitempty"` // the status a move or review leads to
	FeedbackIDs []string `json:"feedbackIds"`
}

// suggest finds the decision an issue's items need, if any: Done issues with
// open items ask for review, canceled ones for a decision, and items behind
// their issue's status (the mapping row suggests, or an admin's own status
// stopped an automatic move) can be moved.
func suggest(issue harbor.LinearIssue, items []ogenfeedback.Summary) *Suggestion {
	var open []string
	for _, i := range items {
		if isOpen(i.Status) {
			open = append(open, i.ID)
		}
	}
	if len(open) == 0 {
		return nil
	}
	switch issue.StateType {
	case linear.StateCompleted:
		return &Suggestion{Kind: SuggestReviewDone, Target: "done", FeedbackIDs: open}
	case linear.StateCanceled:
		if issue.DuplicateOfID != "" {
			return nil
		}
		return &Suggestion{Kind: SuggestCanceled, FeedbackIDs: open}
	}
	t, _ := target(issue.StateType, harbor.LinearMapping{})
	if t == "" {
		return nil
	}
	var behind []string
	for _, i := range items {
		if isOpen(i.Status) && rank(i.Status) < rank(t) {
			behind = append(behind, i.ID)
		}
	}
	if len(behind) == 0 {
		return nil
	}
	return &Suggestion{Kind: SuggestMove, Target: t, FeedbackIDs: behind}
}

// Counts are an issue's linked feedback.
type Counts struct {
	Items      int `json:"items"`
	OpenItems  int `json:"openItems"`
	Testers    int `json:"testers"`
	Workspaces int `json:"workspaces"`
}

func count(items []ogenfeedback.Summary) Counts {
	testers, workspaces := map[string]bool{}, map[string]bool{}
	c := Counts{Items: len(items)}
	for _, i := range items {
		if isOpen(i.Status) {
			c.OpenItems++
		}
		testers[cmpOr(i.Tester.UserID, i.Tester.AccountID)] = true
		workspaces[i.Workspace.TenantID] = true
	}
	c.Testers, c.Workspaces = len(testers), len(workspaces)
	return c
}

// IssueRow is one row of the Linear issues tab.
type IssueRow struct {
	Issue      harbor.LinearIssue `json:"issue"`
	Counts     Counts             `json:"counts"`
	Suggestion *Suggestion        `json:"suggestion"`
}

// IssueFilter narrows the tab: one project, and "not_done" (open issues) or
// "done_open" (done issues with feedback still open).
type IssueFilter struct {
	ProjectID string
	State     string
}

// Issues is the Linear issues tab: every linked issue with its feedback
// counts and the decision it needs. Rows needing one come first.
func (s *Service) Issues(ctx context.Context, f IssueFilter) ([]IssueRow, error) {
	byIssue, err := s.linkedByIssue(ctx)
	if err != nil {
		return nil, err
	}
	keys := make([]string, 0, len(byIssue))
	for id := range byIssue {
		keys = append(keys, id)
	}
	tracked, err := s.repo.Issues(ctx, keys)
	if err != nil {
		return nil, err
	}
	rows := []IssueRow{}
	for _, issue := range tracked {
		if issue.DeletedAt != nil || (f.ProjectID != "" && issue.ProjectID != f.ProjectID) {
			continue
		}
		items := byIssue[issue.IssueID]
		row := IssueRow{Issue: issue, Counts: count(items), Suggestion: suggest(issue, items)}
		done := issue.StateType == linear.StateCompleted || issue.StateType == linear.StateCanceled
		switch f.State {
		case "not_done":
			if done {
				continue
			}
		case "done_open":
			if issue.StateType != linear.StateCompleted || row.Counts.OpenItems == 0 {
				continue
			}
		}
		rows = append(rows, row)
	}
	slices.SortFunc(rows, func(a, b IssueRow) int {
		if c := cmp.Compare(priorityOf(a.Suggestion), priorityOf(b.Suggestion)); c != 0 {
			return c
		}
		return cmp.Compare(updated(b.Issue), updated(a.Issue))
	})
	return rows, nil
}

// priorityOf floats rows needing a decision to the top: done with open items,
// then canceled, then moves, then the rest.
func priorityOf(s *Suggestion) int {
	if s == nil {
		return 3
	}
	switch s.Kind {
	case SuggestReviewDone:
		return 0
	case SuggestCanceled:
		return 1
	default:
		return 2
	}
}

func updated(i harbor.LinearIssue) int64 {
	if i.LinearUpdatedAt != nil {
		return i.LinearUpdatedAt.Unix()
	}
	return i.SyncedAt.Unix()
}

// linkedByIssue groups every linked feedback item by issue id.
func (s *Service) linkedByIssue(ctx context.Context) (map[string][]ogenfeedback.Summary, error) {
	items, err := s.allLinked(ctx)
	if err != nil {
		return nil, err
	}
	out := map[string][]ogenfeedback.Summary{}
	for _, it := range items {
		for _, l := range it.IssueLinks {
			out[l.IssueID] = append(out[l.IssueID], it)
		}
	}
	return out, nil
}

// SearchResult is an issue found from the link drawer, with how much
// feedback is already linked to it.
type SearchResult struct {
	Issue       harbor.LinearIssue `json:"issue"`
	LinkedItems int                `json:"linkedItems"`
}

// Search scopes: open issues, issues in the feedback projects (the defaults),
// or everything.
const (
	ScopeOpen     = "open"
	ScopeFeedback = "feedback"
	ScopeAll      = "all"
)

// Search finds issues to link to.
func (s *Service) Search(ctx context.Context, q, scope string) ([]SearchResult, error) {
	ok, st, err := s.connected(ctx)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, ErrNotConnected
	}
	var f linear.SearchFilter
	switch scope {
	case ScopeOpen, "":
		f.OpenOnly = true
	case ScopeFeedback:
		for _, d := range st.Defaults {
			if d.ProjectID != "" {
				f.ProjectIDs = append(f.ProjectIDs, d.ProjectID)
			}
		}
	}
	issues, err := s.api.SearchIssues(ctx, q, f)
	if err != nil {
		return nil, err
	}
	byIssue, err := s.linkedByIssue(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]SearchResult, 0, len(issues))
	for _, i := range issues {
		out = append(out, SearchResult{Issue: stored(i), LinkedItems: len(byIssue[i.ID])})
	}
	return out, nil
}

// CardLink is one issue on an item's Linear card.
type CardLink struct {
	Issue      harbor.LinearIssue        `json:"issue"`
	Counts     Counts                    `json:"counts"`
	History    []harbor.LinearIssueEvent `json:"history"`
	Suggestion *Suggestion               `json:"suggestion"`
	// Tracked is false for a link Harbor has no record of (made before the
	// integration, or by another Harbor); its fields are Ogen's snapshot.
	Tracked bool `json:"tracked"`
	// MovedFrom are issues Linear marked duplicates of this one, whose items
	// Harbor moved here.
	MovedFrom []harbor.LinearIssue `json:"movedFrom"`
}

// Card is the Linear card on an item page.
type Card struct {
	Status Status     `json:"status"`
	Links  []CardLink `json:"links"`
	// Available is false when Ogen can't be reached; Links is then empty.
	Available bool   `json:"available"`
	Error     string `json:"error,omitempty"`
}

// Card reads the item's linked issues with their history, counts and the
// decision each needs.
func (s *Service) Card(ctx context.Context, feedbackID string) (Card, error) {
	status, err := s.Status(ctx)
	if err != nil {
		return Card{}, err
	}
	detail, err := s.fb.Get(ctx, feedbackID, 0)
	if err != nil {
		return Card{}, err
	}
	out := Card{Status: status, Links: []CardLink{}, Available: true}
	for _, l := range detail.Feedback.Summary.IssueLinks {
		link := CardLink{History: []harbor.LinearIssueEvent{}, MovedFrom: []harbor.LinearIssue{}}
		row, err := s.repo.Issue(ctx, l.IssueID)
		if err != nil {
			return Card{}, err
		}
		if row != nil {
			link.Issue, link.Tracked = *row, true
		} else {
			link.Issue = harbor.LinearIssue{
				IssueID: l.IssueID, Identifier: l.Key, Title: l.Title, URL: l.URL,
				StateName: l.StateName, StateType: l.StateType, SyncedAt: derefTime(l.SyncedAt),
			}
		}
		items, err := s.itemsForKey(ctx, link.Issue.Identifier)
		if err != nil {
			return Card{}, err
		}
		link.Counts = count(items)
		link.Suggestion = suggest(link.Issue, items)
		if link.Tracked {
			if link.History, err = s.repo.Events(ctx, []string{l.IssueID}, 20); err != nil {
				return Card{}, err
			}
			if link.MovedFrom, err = s.repo.DuplicatesOf(ctx, l.IssueID); err != nil {
				return Card{}, err
			}
		}
		out.Links = append(out.Links, link)
	}
	return out, nil
}

func derefTime(t *time.Time) time.Time {
	if t == nil {
		return time.Time{}
	}
	return *t
}
