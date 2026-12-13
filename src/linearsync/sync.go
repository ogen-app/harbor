package linearsync

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"time"

	"github.com/ogen-app/harbor/src/integration/linear"
	"github.com/ogen-app/harbor/src/logging"
	"github.com/ogen-app/harbor/src/repository/harbor"
	"github.com/ogen-app/harbor/src/repository/ogenfeedback"
)

// Feedback statuses this package reads and writes.
const (
	statusNew           = "new"
	statusInReview      = "in_review"
	statusBacklog       = "backlog"
	statusInDevelopment = "in_development"
)

// rank orders feedback statuses by how far along they are. Closed statuses
// (done, rejected, duplicate) rank highest and are never moved by Linear.
func rank(status string) int {
	switch status {
	case statusNew:
		return 0
	case statusInReview:
		return 1
	case statusBacklog:
		return 2
	case statusInDevelopment:
		return 3
	default:
		return 4
	}
}

func isOpen(status string) bool { return rank(status) < 4 }

// target is the feedback status a Linear state type maps to, and whether that
// row of the mapping is automatic. Completed and canceled map to nothing:
// Done is always a suggestion, and canceled asks for a decision.
func target(stateType string, m harbor.LinearMapping) (status string, auto bool) {
	switch stateType {
	case linear.StateTriage, linear.StateBacklog, linear.StateUnstarted:
		return statusBacklog, m.Unstarted == ModeAuto
	case linear.StateStarted:
		return statusInDevelopment, m.Started == ModeAuto
	default:
		return "", false
	}
}

// diff lists the history events between what Harbor had and what Linear says
// now.
func diff(prev, cur harbor.LinearIssue, actor string, at time.Time) []harbor.LinearIssueEvent {
	var out []harbor.LinearIssueEvent
	add := func(field, from, to string) {
		if from != to {
			out = append(out, harbor.LinearIssueEvent{IssueID: cur.IssueID, Field: field, FromValue: from, ToValue: to, ActorName: actor, At: at})
		}
	}
	add("state", prev.StateName, cur.StateName)
	add("assignee", prev.AssigneeName, cur.AssigneeName)
	add("project", prev.ProjectName, cur.ProjectName)
	add("team", prev.TeamKey, cur.TeamKey)
	if prev.Priority != cur.Priority {
		add("priority", strconv.Itoa(prev.Priority), strconv.Itoa(cur.Priority))
	}
	if prev.DuplicateOfID != cur.DuplicateOfID && cur.DuplicateOfID != "" {
		add("duplicate", "", cur.DuplicateOfID)
	}
	return out
}

// Apply takes in what Linear now says about an issue Harbor tracks: it stores
// it, records what changed, refreshes the snapshot on every linked item, and
// moves the items by the mapping (or follows the canonical issue of a
// duplicate). Ogen is brought up to date first and Harbor's own row last, so
// a step that fails leaves Harbor at the old state and the retry (webhook or
// reconcile) redoes every step; each is safe to repeat. It returns the number
// of changes.
func (s *Service) Apply(ctx context.Context, issue linear.Issue, actor string) (int, error) {
	prev, err := s.repo.Issue(ctx, issue.ID)
	if err != nil || prev == nil {
		return 0, err // not an issue Harbor linked
	}
	cur := stored(issue)
	at := s.now().UTC()
	if cur.LinearUpdatedAt != nil {
		at = *cur.LinearUpdatedAt
	}
	events := diff(*prev, cur, actor, at)
	if err := s.applyToFeedback(ctx, *prev, cur); err != nil {
		return 0, err
	}
	if err := s.repo.UpsertIssue(ctx, &cur); err != nil {
		return 0, err
	}
	return len(events), s.repo.AddEvents(ctx, events)
}

// applyToFeedback brings the issue's linked items in Ogen to its new state.
func (s *Service) applyToFeedback(ctx context.Context, prev, cur harbor.LinearIssue) error {
	// After a team move Ogen may hold either key: the old one, or the new one
	// if an earlier attempt got that far.
	items, err := s.itemsForKeys(ctx, prev.Identifier, cur.Identifier)
	if err != nil || len(items) == 0 {
		return err
	}
	// Ogen's snapshot only changes with these fields; writing it otherwise
	// would bump every item's updated time on each reconcile.
	if snapshot(prev) != snapshot(cur) {
		if _, err := s.fb.SetIssueLinks(ctx, ids(items), []ogenfeedback.IssueLink{snapshot(cur)}, ogenfeedback.LinksAdd, linearActor); err != nil {
			return err
		}
	}
	if cur.StateType == linear.StateCanceled && cur.DuplicateOfID != "" {
		return s.followDuplicate(ctx, cur, items)
	}
	if prev.Identifier != cur.Identifier {
		// The card's link carries the key, so the moved issue gets a fresh one.
		if err := s.syncAttachment(ctx, cur); err != nil {
			return err
		}
	}
	return s.move(ctx, items, cur)
}

// move applies the mapping to the items after their issue changed. For each
// open item it takes the least advanced open issue it's linked to (with this
// one at its new state), and moves the item forward to that issue's status
// when that row of the mapping is automatic. It never moves an item back,
// never touches a closed one, and leaves to Ogen the rule that an admin's
// hand-set status wins (the move is then skipped and shows as a suggestion).
func (s *Service) move(ctx context.Context, items []ogenfeedback.Summary, cur harbor.LinearIssue) error {
	st, err := s.repo.Settings(ctx)
	if err != nil {
		return err
	}
	m := normalizeMapping(st.Mapping)
	byTarget := map[string][]string{}
	for _, it := range items {
		if !isOpen(it.Status) {
			continue
		}
		best, bestAuto := "", false
		for _, l := range it.IssueLinks {
			stateType := l.StateType
			if l.IssueID == cur.IssueID {
				stateType = cur.StateType
			}
			t, auto := target(stateType, m)
			if t == "" {
				continue // a done or canceled issue doesn't hold the item back
			}
			if best == "" || rank(t) < rank(best) {
				best, bestAuto = t, auto
			}
		}
		if best != "" && bestAuto && rank(best) > rank(it.Status) {
			byTarget[best] = append(byTarget[best], it.ID)
		}
	}
	for _, t := range []string{statusBacklog, statusInDevelopment} {
		ids := byTarget[t]
		if len(ids) == 0 {
			continue
		}
		// Backlog is quiet; In development tells the tester (once: Ogen
		// doesn't notify again for a status that didn't change).
		res, err := s.fb.SetStatus(ctx, ids, t, "", "", t == statusBacklog, linearActor)
		if err != nil {
			return err
		}
		slog.InfoContext(ctx, "linear: moved feedback", logging.AttrComponent, "linear",
			"issue", cur.Identifier, "to", t, "moved", len(res.Updated), "skipped", len(res.Skipped))
	}
	return nil
}

// followDuplicate moves the items from an issue marked a duplicate to its
// canonical issue, which Harbor tracks from then on.
func (s *Service) followDuplicate(ctx context.Context, dup harbor.LinearIssue, items []ogenfeedback.Summary) error {
	issue, err := s.api.Issue(ctx, dup.DuplicateOfID)
	if err != nil {
		return err
	}
	canonical := stored(issue)
	if err := s.repo.UpsertIssue(ctx, &canonical); err != nil {
		return err
	}
	// The canonical link goes on before the old one comes off, so a failure
	// between the two leaves the items linked to both, never to neither; the
	// retry finds them by the duplicate's key and finishes the move.
	if _, err := s.fb.SetIssueLinks(ctx, ids(items), []ogenfeedback.IssueLink{snapshot(canonical)}, ogenfeedback.LinksAdd, linearActor); err != nil {
		return err
	}
	if _, err := s.fb.SetIssueLinks(ctx, ids(items), []ogenfeedback.IssueLink{{IssueID: dup.IssueID}}, ogenfeedback.LinksRemove, linearActor); err != nil {
		return err
	}
	if err := s.syncAttachment(ctx, canonical); err != nil {
		return err
	}
	if err := s.syncAttachment(ctx, dup); err != nil {
		return err
	}
	moved, err := s.itemsForKey(ctx, canonical.Identifier)
	if err != nil {
		return err
	}
	return s.move(ctx, moved, canonical)
}

// Removed handles an issue deleted in Linear: its items are unlinked (Ogen's
// timeline shows Linear unlinking it) and the issue is kept as deleted.
func (s *Service) Removed(ctx context.Context, issueID, actor string) error {
	prev, err := s.repo.Issue(ctx, issueID)
	if err != nil || prev == nil || prev.DeletedAt != nil {
		return err
	}
	items, err := s.itemsForKey(ctx, prev.Identifier)
	if err != nil {
		return err
	}
	if len(items) > 0 {
		if _, err := s.fb.SetIssueLinks(ctx, ids(items), []ogenfeedback.IssueLink{{IssueID: issueID}}, ogenfeedback.LinksRemove, linearActor); err != nil {
			return err
		}
	}
	now := s.now().UTC()
	if err := s.repo.MarkDeleted(ctx, issueID, now); err != nil {
		return err
	}
	return s.repo.AddEvents(ctx, []harbor.LinearIssueEvent{{IssueID: issueID, Field: "deleted", FromValue: prev.Identifier, ActorName: actor, At: now}})
}

// Revoked records that Linear revoked the app.
func (s *Service) Revoked(ctx context.Context) error {
	if s.api != nil {
		s.api.DropToken()
	}
	return s.repo.PatchConnection(ctx, map[string]any{"revokedAt": s.now().UTC()})
}

// Webhook handles one verified delivery.
func (s *Service) Webhook(ctx context.Context, w linear.Webhook) error {
	if err := s.repo.PatchConnection(ctx, map[string]any{"lastWebhookAt": s.now().UTC()}); err != nil {
		return err
	}
	switch {
	case w.Type == linear.WebhookOAuthApp && w.Action == linear.ActionRevoked:
		return s.Revoked(ctx)
	case w.Type != linear.WebhookIssue || w.Data.ID == "":
		return nil
	case w.Action == linear.ActionRemove:
		return s.Removed(ctx, w.Data.ID, w.ActorName())
	}
	prev, err := s.repo.Issue(ctx, w.Data.ID)
	if err != nil || prev == nil {
		return err // dev and prod may share a team: only issues this Harbor linked
	}
	ok, _, err := s.connected(ctx)
	if err != nil || !ok {
		return err
	}
	// The payload is a partial view; read the whole issue (with its duplicate)
	// so Apply works from one shape whether a webhook or a reconcile calls it.
	issue, err := s.api.Issue(ctx, w.Data.ID)
	if errors.Is(err, linear.ErrIssueNotFound) {
		return s.Removed(ctx, w.Data.ID, w.ActorName())
	}
	if err != nil {
		return err
	}
	n, err := s.Apply(ctx, issue, w.ActorName())
	slog.InfoContext(ctx, "linear webhook", logging.AttrComponent, "linear", "action", w.Action, "issue", issue.Identifier, "changes", n)
	return err
}

// Reconcile refetches every live issue that's still open, or changed in the
// last week, and applies it like a webhook would: it catches what a missed or
// failed delivery left behind. An issue Linear no longer returns was deleted.
func (s *Service) Reconcile(ctx context.Context) error {
	ok, _, err := s.connected(ctx)
	if err != nil || !ok {
		return err
	}
	due, err := s.repo.DueForReconcile(ctx, s.now().Add(-7*24*time.Hour))
	if err != nil {
		return err
	}
	issues, err := s.api.IssuesByIDs(ctx, due)
	if err != nil {
		return err
	}
	seen := map[string]bool{}
	changes := 0
	for _, issue := range issues {
		seen[issue.ID] = true
		n, err := s.Apply(ctx, issue, "")
		if err != nil {
			return err
		}
		changes += n
	}
	for _, id := range due {
		if !seen[id] {
			if err := s.Removed(ctx, id, ""); err != nil {
				return err
			}
			changes++
		}
	}
	slog.InfoContext(ctx, "linear reconcile", logging.AttrComponent, "linear", "issues", len(due), "changes", changes)
	return s.repo.PatchConnection(ctx, map[string]any{
		"lastReconcileAt": s.now().UTC(), "reconcileIssues": len(due), "reconcileChanges": changes,
	})
}
