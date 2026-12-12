package ogenfeedback

import (
	"google.golang.org/protobuf/types/known/structpb"

	feedbackv1 "github.com/ogen-app/harbor/gen/feedback/v1"
)

// Every slice and map a DTO carries is non-nil, so the UI can map over it
// without a null check.

func filterToProto(f Filter) *feedbackv1.FeedbackFilter {
	return &feedbackv1.FeedbackFilter{
		Statuses: f.Statuses, Types: f.Types, Sources: f.Sources,
		TenantId: f.TenantID, TierIds: f.TierIDs, GroupIds: f.GroupIDs,
		Assignee: f.Assignee, HasIssue: f.HasIssue, IssueKey: f.IssueKey,
		IssueStateTypes: f.IssueStateTypes, HasAttachments: f.HasAttachments,
		RatingMin: f.RatingMin, RatingMax: f.RatingMax, Query: f.Query,
		CreatedFrom: tsPtr(f.From), CreatedTo: tsPtr(f.To), Tags: f.Tags,
	}
}

func actorToProto(a Actor) *feedbackv1.Actor {
	return &feedbackv1.Actor{Kind: a.Kind, Email: a.Email, Name: a.Name}
}

func actorFromProto(a *feedbackv1.Actor) Actor {
	return Actor{Kind: a.GetKind(), Email: a.GetEmail(), Name: a.GetName()}
}

func workspaceFromProto(w *feedbackv1.Workspace) Workspace {
	groups := make([]Group, 0, len(w.GetGroups()))
	for _, g := range w.GetGroups() {
		groups = append(groups, Group{ID: g.GetId(), Name: g.GetName()})
	}
	return Workspace{
		TenantID: w.GetTenantId(), Name: w.GetName(), Slug: w.GetSlug(),
		TierID: w.GetTierId(), TierName: w.GetTierName(), Groups: groups,
	}
}

func testerFromProto(t *feedbackv1.Tester) Tester {
	return Tester{
		UserID: t.GetUserId(), AccountID: t.GetAccountId(), Name: t.GetName(),
		Email: t.GetEmail(), Role: t.GetRole(), Removed: t.GetRemoved(),
	}
}

func summaryFromProto(s *feedbackv1.FeedbackSummary) Summary {
	links := make([]IssueLink, 0, len(s.GetIssueLinks()))
	for _, l := range s.GetIssueLinks() {
		links = append(links, IssueLink{
			Provider: l.GetProvider(), IssueID: l.GetIssueId(), Key: l.GetKey(), URL: l.GetUrl(),
			Title: l.GetTitle(), StateType: l.GetStateType(), StateName: l.GetStateName(), SyncedAt: timePtr(l.GetSyncedAt()),
		})
	}
	return Summary{
		ID: s.GetId(), Number: s.GetNumber(), DisplayID: s.GetDisplayId(), Type: s.GetType(),
		Source: s.GetSource(), Title: s.GetTitle(), Status: s.GetStatus(), Rating: s.GetRating(),
		HasAttachments: s.GetHasAttachments(), Tester: testerFromProto(s.GetTester()),
		Workspace: workspaceFromProto(s.GetWorkspace()), AssigneeEmail: s.GetAssigneeEmail(),
		IssueLinks: links, Tags: orEmptySlice(s.GetTags()), MergedIntoID: s.GetMergedIntoId(),
		CreatedAt: s.GetCreatedAt().AsTime(), UpdatedAt: s.GetUpdatedAt().AsTime(), ClosedAt: timePtr(s.GetClosedAt()),
	}
}

func summaries(in []*feedbackv1.FeedbackSummary) []Summary {
	out := make([]Summary, 0, len(in))
	for _, s := range in {
		out = append(out, summaryFromProto(s))
	}
	return out
}

func bulk(updated []*feedbackv1.FeedbackSummary, skipped []*feedbackv1.Skipped) BulkResult {
	out := BulkResult{Updated: summaries(updated), Skipped: make([]Skipped, 0, len(skipped))}
	for _, s := range skipped {
		out.Skipped = append(out.Skipped, Skipped{ID: s.GetId(), Reason: s.GetReason()})
	}
	return out
}

func messageFromProto(m *feedbackv1.Message) Message {
	return Message{
		ID: m.GetId(), FeedbackID: m.GetFeedbackId(), Body: m.GetBody(), Internal: m.GetInternal(),
		AuthorEmail: m.GetAuthorEmail(), AuthorName: m.GetAuthorName(), AuthorLabel: m.GetAuthorLabel(),
		CreatedAt: m.GetCreatedAt().AsTime(), EditedAt: timePtr(m.GetEditedAt()),
	}
}

func detailFromProto(r *feedbackv1.GetFeedbackResponse) Detail {
	f := r.GetFeedback()
	atts := make([]Attachment, 0, len(f.GetAttachments()))
	for _, a := range f.GetAttachments() {
		atts = append(atts, Attachment{
			ID: a.GetId(), Kind: a.GetKind(), Name: a.GetName(), MimeType: a.GetMimeType(),
			SizeBytes: a.GetSizeBytes(), URL: a.GetUrl(), Purged: a.GetPurged(),
			CreatedAt: a.GetCreatedAt().AsTime(), PurgedAt: timePtr(a.GetPurgedAt()),
		})
	}
	timeline := make([]TimelineEntry, 0, len(r.GetTimeline()))
	for _, e := range r.GetTimeline() {
		switch {
		case e.GetMessage() != nil:
			timeline = append(timeline, TimelineEntry{Message: new(messageFromProto(e.GetMessage()))})
		case e.GetEvent() != nil:
			ev := e.GetEvent()
			timeline = append(timeline, TimelineEntry{Event: &Event{
				ID: ev.GetId(), Kind: ev.GetKind(), FromStatus: ev.GetFromStatus(), ToStatus: ev.GetToStatus(),
				Reason: ev.GetReason(), Actor: actorFromProto(ev.GetActor()), Details: structMap(ev.GetDetails()),
				CreatedAt: ev.GetCreatedAt().AsTime(),
			}})
		}
	}
	out := Detail{
		Feedback: Feedback{
			Summary: summaryFromProto(f.GetSummary()), Message: f.GetMessage(),
			Details: structMap(f.GetDetails()), Context: structMap(f.GetContext()),
			PromptKey: f.GetPromptKey(), AssistantMessageID: f.GetAssistantMessageId(),
			Attachments: atts, TesterSeenAt: timePtr(f.GetTesterSeenAt()), FirstReplyAt: timePtr(f.GetFirstReplyAt()),
		},
		Timeline:   timeline,
		Duplicates: summaries(r.GetDuplicates()),
		Reporter: Reporter{
			Tester: testerFromProto(r.GetReporter().GetTester()), Workspace: workspaceFromProto(r.GetReporter().GetWorkspace()),
			FeedbackCount: r.GetReporter().GetFeedbackCount(), OpenCount: r.GetReporter().GetOpenCount(),
		},
	}
	if d := r.GetDuplicateOf(); d != nil {
		out.DuplicateOf = new(summaryFromProto(d))
	}
	return out
}

func counts(in []*feedbackv1.Count) []Count {
	out := make([]Count, 0, len(in))
	for _, c := range in {
		out = append(out, Count{Key: c.GetKey(), Count: c.GetCount()})
	}
	return out
}

func insightsFromProto(in *feedbackv1.Insights) Insights {
	out := Insights{
		Open: in.GetOpen(), New: in.GetNew(), Received: in.GetReceived(), ReceivedPrevious: in.GetReceivedPrevious(),
		Closed: in.GetClosed(), ClosedWithReply: in.GetClosedWithReply(),
		MedianFirstReplySeconds: in.GetMedianFirstReplySeconds(), AvgRating: in.GetAvgRating(), RatingCount: in.GetRatingCount(),
		ByGroup: counts(in.GetByGroup()), BySource: counts(in.GetBySource()),
		TopTags: counts(in.GetTopTags()), RejectReasons: counts(in.GetRejectReasons()),
		Weekly:        make([]Week, 0, len(in.GetWeekly())),
		TopWorkspaces: make([]WorkspaceCount, 0, len(in.GetTopWorkspaces())),
		TopIssues:     make([]IssueCount, 0, len(in.GetTopIssues())),
	}
	for _, w := range in.GetWeekly() {
		out.Weekly = append(out.Weekly, Week{WeekStart: w.GetWeekStart().AsTime(), Counts: orEmpty(w.GetCounts())})
	}
	for _, w := range in.GetTopWorkspaces() {
		out.TopWorkspaces = append(out.TopWorkspaces, WorkspaceCount{
			TenantID: w.GetTenantId(), Name: w.GetName(), Count: w.GetCount(), ByType: orEmpty(w.GetByType()), AvgRating: w.GetAvgRating(),
		})
	}
	for _, i := range in.GetTopIssues() {
		out.TopIssues = append(out.TopIssues, IssueCount{
			Key: i.GetKey(), Title: i.GetTitle(), URL: i.GetUrl(), StateType: i.GetStateType(),
			Testers: i.GetTesters(), OpenItems: i.GetOpenItems(),
		})
	}
	return out
}

func settingsFromProto(s *feedbackv1.FeedbackSettings) Settings {
	return Settings{
		Prompts: orEmpty(s.GetPrompts()), AssistantThumbs: s.GetAssistantThumbs(),
		AttachmentRetentionDays: s.GetAttachmentRetentionDays(), SignAs: s.GetSignAs(), UpdatedAt: timePtr(s.GetUpdatedAt()),
	}
}

func structMap(s *structpb.Struct) map[string]any {
	if s == nil {
		return map[string]any{}
	}
	return s.AsMap()
}

func orEmpty[V any](m map[string]V) map[string]V {
	if m == nil {
		return map[string]V{}
	}
	return m
}

func orEmptySlice(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}
