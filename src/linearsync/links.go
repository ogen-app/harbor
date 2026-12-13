package linearsync

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/ogen-app/harbor/src/integration/linear"
	"github.com/ogen-app/harbor/src/repository/harbor"
	"github.com/ogen-app/harbor/src/repository/ogenfeedback"
)

const (
	maxCreateIDs  = 50
	maxTitleRunes = 255
	// A guard against a page token that never ends, far past any real inbox
	// (100 items a page).
	maxItemPages = 1000
)

// ErrIncomplete is returned when Ogen kept returning pages past the guard.
var ErrIncomplete = errors.New("linear: the linked feedback didn't fit in the pages Harbor reads")

// itemsForKey lists every feedback item linked to the issue with this key,
// whatever its status.
func (s *Service) itemsForKey(ctx context.Context, key string) ([]ogenfeedback.Summary, error) {
	if key == "" {
		return nil, nil
	}
	return s.listAll(ctx, ogenfeedback.Filter{IssueKey: key})
}

// itemsForKeys lists the items linked under any of the keys, once each.
func (s *Service) itemsForKeys(ctx context.Context, keys ...string) ([]ogenfeedback.Summary, error) {
	var out []ogenfeedback.Summary
	seen := map[string]bool{}
	for _, k := range keys {
		if seen["key:"+k] {
			continue
		}
		seen["key:"+k] = true
		items, err := s.itemsForKey(ctx, k)
		if err != nil {
			return nil, err
		}
		for _, it := range items {
			if !seen[it.ID] {
				seen[it.ID] = true
				out = append(out, it)
			}
		}
	}
	return out, nil
}

// allLinked lists every feedback item linked to any issue.
func (s *Service) allLinked(ctx context.Context) ([]ogenfeedback.Summary, error) {
	return s.listAll(ctx, ogenfeedback.Filter{HasIssue: new(true)})
}

func (s *Service) listAll(ctx context.Context, f ogenfeedback.Filter) ([]ogenfeedback.Summary, error) {
	var out []ogenfeedback.Summary
	token := ""
	for range maxItemPages {
		page, err := s.fb.List(ctx, f, "received_asc", 100, token)
		if err != nil {
			return nil, err
		}
		out = append(out, page.Items...)
		if page.NextPageToken == "" {
			return out, nil
		}
		token = page.NextPageToken
	}
	return nil, ErrIncomplete
}

func ids(items []ogenfeedback.Summary) []string {
	out := make([]string, 0, len(items))
	for _, i := range items {
		out = append(out, i.ID)
	}
	return out
}

// snapshot is the issue as Ogen keeps it on each link.
func snapshot(i harbor.LinearIssue) ogenfeedback.IssueLink {
	return ogenfeedback.IssueLink{
		Provider: "linear", IssueID: i.IssueID, Key: i.Identifier, URL: i.URL, Title: i.Title,
		StateType: i.StateType, StateName: i.StateName,
	}
}

// stored converts an issue from Linear into the row Harbor keeps.
func stored(i linear.Issue) harbor.LinearIssue {
	out := harbor.LinearIssue{
		IssueID: i.ID, Identifier: i.Identifier, TeamID: i.Team.ID, TeamKey: i.Team.Key,
		Title: i.Title, URL: i.URL, StateID: i.State.ID, StateName: i.State.Name, StateType: i.State.Type,
		Priority: i.Priority,
	}
	if !i.UpdatedAt.IsZero() {
		out.LinearUpdatedAt = new(i.UpdatedAt)
	}
	if i.Assignee != nil {
		out.AssigneeName = cmpOr(i.Assignee.DisplayName, i.Assignee.Name)
	}
	if i.Project != nil {
		out.ProjectID, out.ProjectName = i.Project.ID, i.Project.Name
	}
	if i.Cycle != nil {
		out.CycleName, out.CycleEndsAt = i.Cycle.Label(), i.Cycle.EndsAt
	}
	if i.DuplicateOf != nil {
		out.DuplicateOfID = i.DuplicateOf.ID
	}
	return out
}

func cmpOr(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

// Draft is what the create drawer opens with.
type Draft struct {
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Type        string   `json:"type"`
	TeamID      string   `json:"teamId"`
	ProjectID   string   `json:"projectId"`
	LabelIDs    []string `json:"labelIds"`
	Priority    int      `json:"priority"`
}

// Draft builds the issue the items would become: the first item's title, a
// description without tester names or emails, the defaults for the first
// item's type, and High priority when any idea is blocking.
func (s *Service) Draft(ctx context.Context, feedbackIDs []string) (Draft, error) {
	if len(feedbackIDs) == 0 || len(feedbackIDs) > maxCreateIDs {
		return Draft{}, invalid("pick 1 to %d items", maxCreateIDs)
	}
	details := make([]ogenfeedback.Detail, 0, len(feedbackIDs))
	for _, id := range feedbackIDs {
		d, err := s.fb.Get(ctx, id, 0)
		if err != nil {
			return Draft{}, err
		}
		details = append(details, d)
	}
	first := details[0].Feedback
	st, err := s.repo.Settings(ctx)
	if err != nil {
		return Draft{}, err
	}
	d := st.Defaults[first.Summary.Type]
	out := Draft{
		Title: first.Summary.Title, Description: describe(details), Type: first.Summary.Type,
		TeamID: d.TeamID, ProjectID: d.ProjectID, LabelIDs: slices.Clone(d.LabelIDs),
	}
	if out.LabelIDs == nil {
		out.LabelIDs = []string{}
	}
	for _, det := range details {
		if impact, _ := det.Feedback.Details["impact"].(string); impact == "blocking" {
			out.Priority = 2
		}
	}
	return out, nil
}

// describe writes the issue description from the items: how many testers,
// the first message as a quote, and the first item's expectation, context
// and errors. It never names a tester.
func describe(details []ogenfeedback.Detail) string {
	var b strings.Builder
	refs := make([]string, 0, len(details))
	testers, workspaces := map[string]bool{}, map[string]bool{}
	for _, d := range details {
		s := d.Feedback.Summary
		refs = append(refs, s.DisplayID)
		testers[cmpOr(s.Tester.UserID, s.Tester.AccountID)] = true
		workspaces[s.Workspace.TenantID] = true
	}
	fmt.Fprintf(&b, "From beta feedback: %s · %s in %s\n\n", strings.Join(refs, ", "),
		plural(len(testers), "tester"), plural(len(workspaces), "workspace"))
	f := details[0].Feedback
	for line := range strings.SplitSeq(strings.TrimSpace(f.Message), "\n") {
		fmt.Fprintf(&b, "> %s\n", line)
	}
	if exp, _ := f.Details["expected"].(string); exp != "" {
		fmt.Fprintf(&b, "\n**Expected:** %s\n", exp)
	}
	var ctxParts []string
	for _, k := range []string{"screen", "route", "ui_version", "api_version"} {
		if v, _ := f.Context[k].(string); v != "" {
			ctxParts = append(ctxParts, v)
		}
	}
	if len(ctxParts) > 0 {
		fmt.Fprintf(&b, "\n**Context:** %s\n", strings.Join(ctxParts, " · "))
	}
	if errs, _ := f.Context["console_errors"].([]any); len(errs) > 0 {
		b.WriteString("\n**Errors:**\n```\n")
		for _, e := range errs {
			fmt.Fprintf(&b, "%v\n", e)
		}
		b.WriteString("```\n")
	}
	return b.String()
}

func plural(n int, word string) string {
	if n == 1 {
		return "1 " + word
	}
	return fmt.Sprintf("%d %ss", n, word)
}

// CreateInput is the create drawer's request.
type CreateInput struct {
	FeedbackIDs []string `json:"feedbackIds"`
	Title       string   `json:"title"`
	Description string   `json:"description"`
	TeamID      string   `json:"teamId"`
	ProjectID   string   `json:"projectId"`
	Priority    int      `json:"priority"`
	AssigneeID  string   `json:"assigneeId"`
	CycleID     string   `json:"cycleId"`
	LabelIDs    []string `json:"labelIds"`
	// ThenBacklog moves the items to Backlog afterwards and tells their
	// testers.
	ThenBacklog bool `json:"thenBacklog"`
}

// Create makes one Linear issue for the items, shown as "<admin> (via Ogen
// Harbor)", links them to it and adds the link-back card.
func (s *Service) Create(ctx context.Context, in CreateInput, a Admin) (harbor.LinearIssue, error) {
	in.Title = strings.TrimSpace(in.Title)
	switch {
	case len(in.FeedbackIDs) == 0 || len(in.FeedbackIDs) > maxCreateIDs:
		return harbor.LinearIssue{}, invalid("pick 1 to %d items", maxCreateIDs)
	case in.Title == "" || utf8.RuneCountInString(in.Title) > maxTitleRunes:
		return harbor.LinearIssue{}, invalid("the title must be 1 to %d characters", maxTitleRunes)
	case in.TeamID == "":
		return harbor.LinearIssue{}, invalid("pick a team")
	case in.Priority < 0 || in.Priority > 4:
		return harbor.LinearIssue{}, invalid("priority must be 0 to 4")
	}
	ok, _, err := s.connected(ctx)
	if err != nil {
		return harbor.LinearIssue{}, err
	}
	if !ok {
		return harbor.LinearIssue{}, ErrNotConnected
	}
	issue, err := s.api.CreateIssue(ctx, linear.CreateIssueInput{
		ID:    uuid.NewString(),
		Title: in.Title, Description: in.Description, TeamID: in.TeamID, ProjectID: in.ProjectID,
		Priority: in.Priority, AssigneeID: in.AssigneeID, CycleID: in.CycleID, LabelIDs: in.LabelIDs,
		CreateAsUser: cmpOr(a.Name, a.Email), DisplayIconURL: a.Picture,
	})
	if err != nil {
		return harbor.LinearIssue{}, err
	}
	row, err := s.link(ctx, in.FeedbackIDs, issue, a.actor())
	if err != nil {
		return row, err
	}
	if in.ThenBacklog {
		if _, err := s.fb.SetStatus(ctx, in.FeedbackIDs, "backlog", "", "", false, a.actor()); err != nil {
			return row, err
		}
	}
	return row, nil
}

// keyPattern finds an issue key (CON-123) in a pasted key or Linear URL.
var keyPattern = regexp.MustCompile(`\b([A-Za-z][A-Za-z0-9]{0,9}-\d+)\b`)

// resolveRef turns a pasted issue id, key or URL into what Linear's issue
// lookup takes.
func resolveRef(ref string) (string, error) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return "", invalid("paste an issue key or URL")
	}
	if u, err := url.Parse(ref); err == nil && u.Host != "" {
		if !strings.HasSuffix(u.Host, "linear.app") {
			return "", invalid("that isn't a Linear link")
		}
		if m := keyPattern.FindStringSubmatch(u.Path); m != nil {
			return strings.ToUpper(m[1]), nil
		}
		return "", invalid("no issue key in that link")
	}
	if m := keyPattern.FindStringSubmatch(ref); m != nil && m[1] == ref {
		return strings.ToUpper(ref), nil
	}
	return ref, nil // an issue id
}

// Link links the items to an existing issue, found by id, key or URL.
func (s *Service) Link(ctx context.Context, feedbackIDs []string, ref string, a Admin) (harbor.LinearIssue, error) {
	if len(feedbackIDs) == 0 || len(feedbackIDs) > maxCreateIDs {
		return harbor.LinearIssue{}, invalid("pick 1 to %d items", maxCreateIDs)
	}
	key, err := resolveRef(ref)
	if err != nil {
		return harbor.LinearIssue{}, err
	}
	ok, _, err := s.connected(ctx)
	if err != nil {
		return harbor.LinearIssue{}, err
	}
	if !ok {
		return harbor.LinearIssue{}, ErrNotConnected
	}
	issue, err := s.api.Issue(ctx, key)
	if err != nil {
		return harbor.LinearIssue{}, err
	}
	return s.link(ctx, feedbackIDs, issue, a.actor())
}

// link stores the issue, records the links in Ogen and refreshes the card.
func (s *Service) link(ctx context.Context, feedbackIDs []string, issue linear.Issue, actor ogenfeedback.Actor) (harbor.LinearIssue, error) {
	row := stored(issue)
	if err := s.repo.UpsertIssue(ctx, &row); err != nil {
		return row, err
	}
	if _, err := s.fb.SetIssueLinks(ctx, feedbackIDs, []ogenfeedback.IssueLink{snapshot(row)}, ogenfeedback.LinksAdd, actor); err != nil {
		return row, err
	}
	return row, s.syncAttachment(ctx, row)
}

// Unlink drops the items' link to the issue and recounts its card.
func (s *Service) Unlink(ctx context.Context, feedbackIDs []string, issueID string, a Admin) error {
	if len(feedbackIDs) == 0 || len(feedbackIDs) > maxCreateIDs || issueID == "" {
		return invalid("pick the items and the issue to unlink")
	}
	if _, err := s.fb.SetIssueLinks(ctx, feedbackIDs, []ogenfeedback.IssueLink{{IssueID: issueID}}, ogenfeedback.LinksRemove, a.actor()); err != nil {
		return err
	}
	row, err := s.repo.Issue(ctx, issueID)
	if err != nil || row == nil {
		return err
	}
	if ok, _, err := s.connected(ctx); err != nil || !ok {
		return err // the card catches up when Linear is connected again
	}
	return s.syncAttachment(ctx, *row)
}

// syncAttachment keeps the link-back card on the issue counting its testers
// and workspaces. Linear keeps a card even when nothing is linked, so then it
// says so.
func (s *Service) syncAttachment(ctx context.Context, row harbor.LinearIssue) error {
	if s.publicURL == "" || s.api == nil {
		return nil
	}
	items, err := s.itemsForKey(ctx, row.Identifier)
	if err != nil {
		return err
	}
	return s.api.UpsertAttachment(ctx, card(s.publicURL, row, items))
}

// card is the link-back attachment for an issue and its linked items.
func card(publicURL string, row harbor.LinearIssue, items []ogenfeedback.Summary) linear.Attachment {
	testers := map[string]bool{}
	var workspaces []string
	seen := map[string]bool{}
	for _, i := range items {
		testers[cmpOr(i.Tester.UserID, i.Tester.AccountID)] = true
		if name := cmpOr(i.Workspace.Name, i.Workspace.TenantID); !seen[name] {
			seen[name] = true
			workspaces = append(workspaces, name)
		}
	}
	a := linear.Attachment{
		IssueID: row.IssueID,
		URL:     fmt.Sprintf("%s/feedback?tab=all&issueKey=%s", publicURL, url.QueryEscape(row.Identifier)),
		IconURL: publicURL + "/apple-touch-icon.png",
	}
	if len(items) == 0 {
		a.Title = "No beta feedback linked any more"
		return a
	}
	a.Title = fmt.Sprintf("Beta feedback · %s, %s", plural(len(testers), "tester"), plural(len(workspaces), "workspace"))
	shown := workspaces[:min(3, len(workspaces))]
	a.Subtitle = strings.Join(shown, ", ")
	if extra := len(workspaces) - len(shown); extra > 0 {
		a.Subtitle += fmt.Sprintf(" +%d", extra)
	}
	return a
}
