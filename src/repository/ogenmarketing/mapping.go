package ogenmarketing

import (
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	emailv1 "github.com/ogen-app/harbor/gen/email/v1"
)

// Condition is one contact filter or segment rule. marketing.proto lists the
// fields and operators; Ogen validates them.
type Condition struct {
	Field  string   `json:"field"`
	Op     string   `json:"op"`
	Values []string `json:"values"`
}

// Rules is a segment's definition. Match is "all" (default) or "any".
type Rules struct {
	Match      string      `json:"match"`
	Conditions []Condition `json:"conditions"`
}

// Consent is how an imported contact agreed to be emailed. At and By are set
// by Ogen.
type Consent struct {
	Method    string     `json:"method"`
	Statement string     `json:"statement"`
	At        *time.Time `json:"at"`
	By        string     `json:"by"`
}

// ContactTopic is one topic as it stands for a contact. Source is default
// (never chosen), user, link, operator or import.
type ContactTopic struct {
	Key        string     `json:"key"`
	Subscribed bool       `json:"subscribed"`
	Source     string     `json:"source"`
	ChangedAt  *time.Time `json:"changedAt"`
	ChangedBy  string     `json:"changedBy"`
}

// ContactWorkspace is one of an account contact's memberships.
type ContactWorkspace struct {
	TenantID        string `json:"tenantId"`
	TenantName      string `json:"tenantName"`
	UserID          string `json:"userId"`
	Role            string `json:"role"`
	TierID          string `json:"tierId"`
	TierName        string `json:"tierName"`
	WorkspaceStatus string `json:"workspaceStatus"`
	WeeklyReport    bool   `json:"weeklyReport"`
}

// Contact is one address. Status is blocked, unsubscribed, pending,
// some_topics_off or subscribed; Source is account, import or manual.
type Contact struct {
	ID           string             `json:"id"`
	Email        string             `json:"email"`
	Name         string             `json:"name"`
	AccountID    string             `json:"accountId"`
	Source       string             `json:"source"`
	Status       string             `json:"status"`
	Topics       []ContactTopic     `json:"topics"`
	Consent      *Consent           `json:"consent"`
	ConfirmedAt  *time.Time         `json:"confirmedAt"`
	CreatedAt    time.Time          `json:"createdAt"`
	LastActiveAt *time.Time         `json:"lastActiveAt"`
	LastOpenedAt *time.Time         `json:"lastOpenedAt"`
	Workspaces   []ContactWorkspace `json:"workspaces"`
}

// RecentEmail is one of a contact's last marketing emails.
type RecentEmail struct {
	ID          string     `json:"id"`
	TemplateID  string     `json:"templateId"`
	Status      string     `json:"status"`
	OpensCount  int32      `json:"opensCount"`
	ClicksCount int32      `json:"clicksCount"`
	LastEventAt *time.Time `json:"lastEventAt"`
	CreatedAt   time.Time  `json:"createdAt"`
}

// ContactDetail is a contact with the lists it is in, its suppressions and
// its last 10 marketing emails.
type ContactDetail struct {
	Contact      Contact       `json:"contact"`
	Lists        []Audience    `json:"lists"`
	Suppressions []Suppression `json:"suppressions"`
	RecentEmails []RecentEmail `json:"recentEmails"`
}

// ContactQuery narrows contacts: ANDed conditions, a name or email substring,
// and membership of a list or segment.
type ContactQuery struct {
	Conditions []Condition
	Query      string
	AudienceID string
}

// ContactPage is one keyset page. NextPageToken is "" on the last page.
type ContactPage struct {
	Items         []Contact
	NextPageToken string
}

// TopicReach is how many contacts a send naming the topic would reach.
type TopicReach struct {
	Key   string `json:"key"`
	Reach int32  `json:"reach"`
}

// ContactCount is how many contacts match, and each active topic's reach
// among them.
type ContactCount struct {
	Total  int32        `json:"total"`
	Topics []TopicReach `json:"topics"`
}

// Topic is what contacts subscribe to and a send is made "as".
type Topic struct {
	Key          string     `json:"key"`
	Name         string     `json:"name"`
	Description  string     `json:"description"`
	SubscribeNew bool       `json:"subscribeNew"`
	Position     int32      `json:"position"`
	CreatedAt    time.Time  `json:"createdAt"`
	ArchivedAt   *time.Time `json:"archivedAt"`
	Reach        int32      `json:"reach"`
}

// TopicInput is what the topic form sends. Key and SubscribeNew are fixed
// once created; Position applies to updates only.
type TopicInput struct {
	Key          string `json:"key"`
	Name         string `json:"name"`
	Description  string `json:"description"`
	SubscribeNew bool   `json:"subscribeNew"`
	Position     int32  `json:"position"`
}

// Suppression blocks an address: scope marketing (unsubscribed from
// everything) or all (a bounce or complaint).
type Suppression struct {
	ID        string    `json:"id"`
	Email     string    `json:"email"`
	Scope     string    `json:"scope"`
	Reason    string    `json:"reason"`
	Source    string    `json:"source"`
	CreatedAt time.Time `json:"createdAt"`
}

// SuppressionPage is one keyset page.
type SuppressionPage struct {
	Items         []Suppression
	NextPageToken string
}

// Audience is a list (static, or synced from a tenant group when GroupID is
// set) or a segment (Rules).
type Audience struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Kind        string    `json:"kind"`
	Rules       *Rules    `json:"rules"`
	GroupID     string    `json:"groupId"`
	CreatedBy   string    `json:"createdBy"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
	MemberCount int32     `json:"memberCount"`
}

// AudienceInput is what the list and segment forms send. Kind and GroupID
// apply on create only.
type AudienceInput struct {
	Name    string `json:"name"`
	Kind    string `json:"kind"`
	Rules   *Rules `json:"rules"`
	GroupID string `json:"groupId"`
}

// Preview is a live count of a segment's matches.
type Preview struct {
	Count          int32        `json:"count"`
	WorkspaceCount int32        `json:"workspaceCount"`
	Sample         []Contact    `json:"sample"`
	Topics         []TopicReach `json:"topics"`
}

// ImportMapping says which 0-based CSV columns hold the address and the name
// (-1 for none).
type ImportMapping struct {
	EmailColumn int32 `json:"emailColumn"`
	NameColumn  int32 `json:"nameColumn"`
}

// ImportPreparation is a CSV's header row, its size and first rows, and
// Ogen's guess at the mapping.
type ImportPreparation struct {
	Headers          []string      `json:"headers"`
	RowCount         int32         `json:"rowCount"`
	Sample           [][]string    `json:"sample"`
	SuggestedMapping ImportMapping `json:"suggestedMapping"`
}

// ImportProblem is a row the import skips. Row is 1-based, counting the
// header; Reason is invalid_email, duplicate or missing_email.
type ImportProblem struct {
	Row    int32  `json:"row"`
	Value  string `json:"value"`
	Reason string `json:"reason"`
}

// ImportReview is the dry run's counts and the first skipped rows.
type ImportReview struct {
	NewCount        int32           `json:"newCount"`
	ExistingCount   int32           `json:"existingCount"`
	SuppressedCount int32           `json:"suppressedCount"`
	InvalidCount    int32           `json:"invalidCount"`
	Problems        []ImportProblem `json:"problems"`
}

// ImportCommit is everything the import's consent step decided.
type ImportCommit struct {
	Mapping          ImportMapping `json:"mapping"`
	Consent          Consent       `json:"consent"`
	Topics           []string      `json:"topics"`
	ListID           string        `json:"listId"`
	NewListName      string        `json:"newListName"`
	SkipConfirmation bool          `json:"skipConfirmation"`
}

// ImportResult is what a commit wrote.
type ImportResult struct {
	Created           int32  `json:"created"`
	Existing          int32  `json:"existing"`
	Suppressed        int32  `json:"suppressed"`
	Invalid           int32  `json:"invalid"`
	ConfirmationsSent int32  `json:"confirmationsSent"`
	ListID            string `json:"listId"`
}

// ── proto → DTO ──────────────────────────────────────────────────────────────
// Slices are never nil, so the UI can map over them without a null guard.

func contactsFromProto(in []*emailv1.Contact) []Contact {
	out := make([]Contact, 0, len(in))
	for _, c := range in {
		out = append(out, contactFromProto(c))
	}
	return out
}

func contactFromProto(c *emailv1.Contact) Contact {
	if c == nil {
		return Contact{Topics: []ContactTopic{}, Workspaces: []ContactWorkspace{}}
	}
	topics := make([]ContactTopic, 0, len(c.GetTopics()))
	for _, t := range c.GetTopics() {
		topics = append(topics, ContactTopic{
			Key:        t.GetKey(),
			Subscribed: t.GetSubscribed(),
			Source:     t.GetSource(),
			ChangedAt:  timePtr(t.GetChangedAt()),
			ChangedBy:  t.GetChangedBy(),
		})
	}
	workspaces := make([]ContactWorkspace, 0, len(c.GetWorkspaces()))
	for _, w := range c.GetWorkspaces() {
		workspaces = append(workspaces, ContactWorkspace{
			TenantID:        w.GetTenantId(),
			TenantName:      w.GetTenantName(),
			UserID:          w.GetUserId(),
			Role:            w.GetRole(),
			TierID:          w.GetTierId(),
			TierName:        w.GetTierName(),
			WorkspaceStatus: w.GetWorkspaceStatus(),
			WeeklyReport:    w.GetWeeklyReport(),
		})
	}
	var consent *Consent
	if p := c.GetConsent(); p != nil {
		consent = &Consent{Method: p.GetMethod(), Statement: p.GetStatement(), At: timePtr(p.GetAt()), By: p.GetBy()}
	}
	return Contact{
		ID:           c.GetId(),
		Email:        c.GetEmail(),
		Name:         c.GetName(),
		AccountID:    c.GetAccountId(),
		Source:       c.GetSource(),
		Status:       c.GetStatus(),
		Topics:       topics,
		Consent:      consent,
		ConfirmedAt:  timePtr(c.GetConfirmedAt()),
		CreatedAt:    c.GetCreatedAt().AsTime(),
		LastActiveAt: timePtr(c.GetLastActiveAt()),
		LastOpenedAt: timePtr(c.GetLastOpenedAt()),
		Workspaces:   workspaces,
	}
}

func contactDetailFromProto(r *emailv1.GetContactResponse) ContactDetail {
	emails := make([]RecentEmail, 0, len(r.GetRecentEmails()))
	for _, e := range r.GetRecentEmails() {
		emails = append(emails, RecentEmail{
			ID:          e.GetId(),
			TemplateID:  e.GetTemplateId(),
			Status:      e.GetStatus(),
			OpensCount:  e.GetOpensCount(),
			ClicksCount: e.GetClicksCount(),
			LastEventAt: timePtr(e.GetLastEventAt()),
			CreatedAt:   e.GetCreatedAt().AsTime(),
		})
	}
	return ContactDetail{
		Contact:      contactFromProto(r.GetContact()),
		Lists:        audiencesFromProto(r.GetLists()),
		Suppressions: suppressionsFromProto(r.GetSuppressions()),
		RecentEmails: emails,
	}
}

func reachFromProto(in []*emailv1.TopicReach) []TopicReach {
	out := make([]TopicReach, 0, len(in))
	for _, t := range in {
		out = append(out, TopicReach{Key: t.GetKey(), Reach: t.GetReach()})
	}
	return out
}

func topicFromProto(t *emailv1.Topic) Topic {
	return Topic{
		Key:          t.GetKey(),
		Name:         t.GetName(),
		Description:  t.GetDescription(),
		SubscribeNew: t.GetSubscribeNew(),
		Position:     t.GetPosition(),
		CreatedAt:    t.GetCreatedAt().AsTime(),
		ArchivedAt:   timePtr(t.GetArchivedAt()),
		Reach:        t.GetReach(),
	}
}

func suppressionsFromProto(in []*emailv1.Suppression) []Suppression {
	out := make([]Suppression, 0, len(in))
	for _, s := range in {
		out = append(out, Suppression{
			ID:        s.GetId(),
			Email:     s.GetEmail(),
			Scope:     s.GetScope(),
			Reason:    s.GetReason(),
			Source:    s.GetSource(),
			CreatedAt: s.GetCreatedAt().AsTime(),
		})
	}
	return out
}

func audiencesFromProto(in []*emailv1.Audience) []Audience {
	out := make([]Audience, 0, len(in))
	for _, a := range in {
		out = append(out, audienceFromProto(a))
	}
	return out
}

func audienceFromProto(a *emailv1.Audience) Audience {
	return Audience{
		ID:          a.GetId(),
		Name:        a.GetName(),
		Kind:        a.GetKind(),
		Rules:       rulesFromProto(a.GetRules()),
		GroupID:     a.GetGroupId(),
		CreatedBy:   a.GetCreatedBy(),
		CreatedAt:   a.GetCreatedAt().AsTime(),
		UpdatedAt:   a.GetUpdatedAt().AsTime(),
		MemberCount: a.GetMemberCount(),
	}
}

func rulesFromProto(r *emailv1.Rules) *Rules {
	if r == nil {
		return nil
	}
	conds := make([]Condition, 0, len(r.GetConditions()))
	for _, c := range r.GetConditions() {
		conds = append(conds, Condition{Field: c.GetField(), Op: c.GetOp(), Values: nonNil(c.GetValues())})
	}
	return &Rules{Match: r.GetMatch(), Conditions: conds}
}

func mappingFromProto(m *emailv1.ImportMapping) ImportMapping {
	if m == nil {
		return ImportMapping{EmailColumn: -1, NameColumn: -1}
	}
	return ImportMapping{EmailColumn: m.GetEmailColumn(), NameColumn: m.GetNameColumn()}
}

// ── DTO → proto ──────────────────────────────────────────────────────────────

func conditionsToProto(in []Condition) []*emailv1.Condition {
	out := make([]*emailv1.Condition, 0, len(in))
	for _, c := range in {
		out = append(out, &emailv1.Condition{Field: c.Field, Op: c.Op, Values: c.Values})
	}
	return out
}

func rulesToProto(r *Rules) *emailv1.Rules {
	if r == nil {
		return nil
	}
	return &emailv1.Rules{Match: r.Match, Conditions: conditionsToProto(r.Conditions)}
}

func mappingToProto(m ImportMapping) *emailv1.ImportMapping {
	return &emailv1.ImportMapping{EmailColumn: m.EmailColumn, NameColumn: m.NameColumn}
}

// timePtr maps an unset (or zero) proto timestamp to nil, so the UI can tell
// "never" from a real instant.
func timePtr(ts *timestamppb.Timestamp) *time.Time {
	if ts == nil || (ts.GetSeconds() == 0 && ts.GetNanos() == 0) {
		return nil
	}
	t := ts.AsTime()
	return &t
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}
