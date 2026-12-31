package ogenmarketing

import (
	"encoding/json"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	emailv1 "github.com/ogen-app/harbor/gen/email/v1"
	"github.com/ogen-app/harbor/src/repository/ogenemail"
)

// emptyDocument is the content of a broadcast with nothing written yet.
var emptyDocument = json.RawMessage("[]")

// BroadcastTotals counts a broadcast's emails by how far they got; each count
// includes the later stages.
type BroadcastTotals struct {
	Sent      int32 `json:"sent"`
	Delivered int32 `json:"delivered"`
	Opened    int32 `json:"opened"`
	Clicked   int32 `json:"clicked"`
	NotSent   int32 `json:"notSent"`
}

// Broadcast is a one-off send to an audience as a topic. Content is the
// BlockNote document, a JSON array of blocks; it is left out of list rows.
// Status is draft, scheduled, sending, sent or stopped.
type Broadcast struct {
	ID             string          `json:"id"`
	Name           string          `json:"name"`
	Label          string          `json:"label"`
	Subject        string          `json:"subject"`
	PreviewText    string          `json:"previewText"`
	FromName       string          `json:"fromName"`
	From           string          `json:"from"`
	ReplyTo        string          `json:"replyTo"`
	Topic          string          `json:"topic"`
	AudienceID     string          `json:"audienceId"`
	Content        json.RawMessage `json:"content,omitempty"`
	ContentVersion int32           `json:"contentVersion"`
	ReleaseNumber  int32           `json:"releaseNumber"`
	Status         string          `json:"status"`
	ScheduledAt    *time.Time      `json:"scheduledAt"`
	StartedAt      *time.Time      `json:"startedAt"`
	FinishedAt     *time.Time      `json:"finishedAt"`
	CreatedBy      string          `json:"createdBy"`
	UpdatedBy      string          `json:"updatedBy"`
	CreatedAt      time.Time       `json:"createdAt"`
	UpdatedAt      time.Time       `json:"updatedAt"`
	Totals         BroadcastTotals `json:"totals"`
}

// BroadcastPage is one keyset page of broadcasts.
type BroadcastPage struct {
	Items         []Broadcast
	NextPageToken string
}

// BroadcastInput is every editable field of a draft. Content nil saves an
// empty document.
type BroadcastInput struct {
	Name        string          `json:"name"`
	Label       string          `json:"label"`
	Subject     string          `json:"subject"`
	PreviewText string          `json:"previewText"`
	FromName    string          `json:"fromName"`
	ReplyTo     string          `json:"replyTo"`
	Topic       string          `json:"topic"`
	AudienceID  string          `json:"audienceId"`
	Content     json.RawMessage `json:"content"`
}

// PreviewInput is what to render: the saved broadcast ID with any unsaved
// fields laid over it. A nil field keeps the saved value; a set one replaces
// it, empty included. ContactID fills the personal fields; empty uses each
// field's fallback.
type PreviewInput struct {
	ID          string          `json:"id"`
	Content     json.RawMessage `json:"content"`
	Topic       *string         `json:"topic"`
	PreviewText *string         `json:"previewText"`
	Subject     *string         `json:"subject"`
	ContactID   string          `json:"contactId"`
}

// RenderedEmail is a broadcast as one contact gets it.
type RenderedEmail struct {
	Subject   string `json:"subject"`
	HTML      string `json:"html"`
	Text      string `json:"text"`
	SizeBytes int32  `json:"sizeBytes"`
}

// BroadcastCheck is one review check. Key is content, audience, topic,
// sender, size or image_alt; Level is ok, warning or error, and only an error
// stops scheduling.
type BroadcastCheck struct {
	Key     string `json:"key"`
	Level   string `json:"level"`
	Message string `json:"message"`
	BlockID string `json:"blockId"`
}

// BroadcastReach is who the audience reaches now; each contact is counted
// once, under the first reason that keeps them out.
type BroadcastReach struct {
	Total       int32 `json:"total"`
	Reachable   int32 `json:"reachable"`
	Suppressed  int32 `json:"suppressed"`
	Unconfirmed int32 `json:"unconfirmed"`
	TopicOff    int32 `json:"topicOff"`
}

// BroadcastReview is the checks scheduling runs, without scheduling.
type BroadcastReview struct {
	Checks    []BroadcastCheck `json:"checks"`
	Reach     BroadcastReach   `json:"reach"`
	SizeBytes int32            `json:"sizeBytes"`
}

// ScheduleResult is the scheduled broadcast and every check, warnings
// included.
type ScheduleResult struct {
	Broadcast Broadcast        `json:"broadcast"`
	Checks    []BroadcastCheck `json:"checks"`
}

// BroadcastFunnel is how far a broadcast's emails got. Rates are fractions:
// delivered of sent, opened and clicked of delivered.
type BroadcastFunnel struct {
	Sent          int32   `json:"sent"`
	Delivered     int32   `json:"delivered"`
	Opened        int32   `json:"opened"`
	Clicked       int32   `json:"clicked"`
	DeliveredRate float64 `json:"deliveredRate"`
	OpenRate      float64 `json:"openRate"`
	ClickRate     float64 `json:"clickRate"`
}

// BroadcastProblems are the counts Gmail and Yahoo hold bulk senders to.
// Rates are fractions of delivered.
type BroadcastProblems struct {
	Unsubscribed    int32   `json:"unsubscribed"`
	Bounced         int32   `json:"bounced"`
	Complained      int32   `json:"complained"`
	UnsubscribeRate float64 `json:"unsubscribeRate"`
	BounceRate      float64 `json:"bounceRate"`
	ComplaintRate   float64 `json:"complaintRate"`
}

// BroadcastNotSent counts who in the audience didn't get it, by reason.
type BroadcastNotSent struct {
	TopicOff    int32 `json:"topicOff"`
	Suppressed  int32 `json:"suppressed"`
	Unconfirmed int32 `json:"unconfirmed"`
	Stopped     int32 `json:"stopped"`
	Failed      int32 `json:"failed"`
}

// OpenBucket is the first opens in the two hours from Start.
type OpenBucket struct {
	Start time.Time `json:"start"`
	Opens int32     `json:"opens"`
}

// LinkClicks is one link's clicks. Label is the link's words and its block;
// empty for a link the email no longer has.
type LinkClicks struct {
	URL    string  `json:"url"`
	Label  string  `json:"label"`
	Clicks int32   `json:"clicks"`
	Rate   float64 `json:"rate"`
}

// TierRow is the funnel for contacts whose first workspace is on a tier;
// TierID is empty for contacts with no workspace.
type TierRow struct {
	TierID       string `json:"tierId"`
	TierName     string `json:"tierName"`
	Sent         int32  `json:"sent"`
	Opened       int32  `json:"opened"`
	Clicked      int32  `json:"clicked"`
	Unsubscribed int32  `json:"unsubscribed"`
}

// BroadcastComparison is the previous broadcast sent as the same topic.
type BroadcastComparison struct {
	BroadcastID string            `json:"broadcastId"`
	Name        string            `json:"name"`
	StartedAt   *time.Time        `json:"startedAt"`
	Funnel      BroadcastFunnel   `json:"funnel"`
	Problems    BroadcastProblems `json:"problems"`
}

// BroadcastReport is what a started broadcast did. Previous is nil when no
// earlier broadcast was sent as the topic.
type BroadcastReport struct {
	Broadcast Broadcast            `json:"broadcast"`
	Funnel    BroadcastFunnel      `json:"funnel"`
	Problems  BroadcastProblems    `json:"problems"`
	NotSent   BroadcastNotSent     `json:"notSent"`
	Opens     []OpenBucket         `json:"opens"`
	Links     []LinkClicks         `json:"links"`
	Tiers     []TierRow            `json:"tiers"`
	Previous  *BroadcastComparison `json:"previous"`
}

// Recipient is one of a broadcast's emails with the contact it went to.
type Recipient struct {
	ogenemail.EmailSummary
	ContactID   string `json:"contactId"`
	ContactName string `json:"contactName"`
}

// RecipientPage is one keyset page of recipients.
type RecipientPage struct {
	Items         []Recipient
	NextPageToken string
}

// SentEmail is one Sent log row. Source is broadcast; WorkspaceName is the
// contact's first workspace, empty for a contact with none.
type SentEmail struct {
	ogenemail.EmailSummary
	Source        string `json:"source"`
	BroadcastID   string `json:"broadcastId"`
	BroadcastName string `json:"broadcastName"`
	Subject       string `json:"subject"`
	ContactID     string `json:"contactId"`
	ContactName   string `json:"contactName"`
	WorkspaceName string `json:"workspaceName"`
}

// SentFilter narrows the Sent log. Every field is optional.
type SentFilter struct {
	Source      string
	BroadcastID string
	Topic       string
	Status      []string
	From        *time.Time
	To          *time.Time
	Recipient   string
}

// SentPage is one keyset page of the Sent log.
type SentPage struct {
	Items         []SentEmail
	NextPageToken string
}

// EmailImage is one image in the library. URL is public and permanent: what
// an image block's url is.
type EmailImage struct {
	ID          string    `json:"id"`
	URL         string    `json:"url"`
	Width       int32     `json:"width"`
	Height      int32     `json:"height"`
	Bytes       int32     `json:"bytes"`
	ContentType string    `json:"contentType"`
	Alt         string    `json:"alt"`
	UploadedBy  string    `json:"uploadedBy"`
	CreatedAt   time.Time `json:"createdAt"`
}

// ImagePage is one keyset page of the library.
type ImagePage struct {
	Items         []EmailImage
	NextPageToken string
}

// SavedBlock is a group of blocks the team reuses. UsedIn counts the
// broadcasts holding a copy.
type SavedBlock struct {
	ID          string          `json:"id"`
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Blocks      json.RawMessage `json:"blocks"`
	UsedIn      int32           `json:"usedIn"`
	CreatedBy   string          `json:"createdBy"`
	CreatedAt   time.Time       `json:"createdAt"`
	UpdatedAt   time.Time       `json:"updatedAt"`
}

// SavedBlockInput is a saved block's name, description and blocks.
type SavedBlockInput struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Blocks      json.RawMessage `json:"blocks"`
}

// Release is a published release of the website changelog. BroadcastID is
// the newest broadcast built from it.
type Release struct {
	Number      int32  `json:"number"`
	Title       string `json:"title"`
	Summary     string `json:"summary"`
	Date        string `json:"date"`
	CoverURL    string `json:"coverUrl"`
	Highlights  int32  `json:"highlights"`
	Fixes       int32  `json:"fixes"`
	BroadcastID string `json:"broadcastId"`
}

// FromReleaseInput is the release to build a draft from. An empty Topic is
// product_updates.
type FromReleaseInput struct {
	Number     int32  `json:"number"`
	AudienceID string `json:"audienceId"`
	Topic      string `json:"topic"`
}

// document turns stored JSON into a raw message the handler can embed. Ogen
// stores an array; anything that isn't valid JSON is served as empty rather
// than breaking the response.
func document(s string) json.RawMessage {
	if s == "" || !json.Valid([]byte(s)) {
		return emptyDocument
	}
	return json.RawMessage(s)
}

// documentString is what Ogen takes for content: nil is an empty document.
func documentString(raw json.RawMessage) string {
	if len(raw) == 0 {
		return string(emptyDocument)
	}
	return string(raw)
}

func broadcastFromProto(b *emailv1.Broadcast, withContent bool) Broadcast {
	out := Broadcast{
		ID:             b.GetId(),
		Name:           b.GetName(),
		Label:          b.GetLabel(),
		Subject:        b.GetSubject(),
		PreviewText:    b.GetPreviewText(),
		FromName:       b.GetFromName(),
		From:           b.GetFrom(),
		ReplyTo:        b.GetReplyTo(),
		Topic:          b.GetTopic(),
		AudienceID:     b.GetAudienceId(),
		ContentVersion: b.GetContentVersion(),
		ReleaseNumber:  b.GetReleaseNumber(),
		Status:         b.GetStatus(),
		ScheduledAt:    timePtr(b.GetScheduledAt()),
		StartedAt:      timePtr(b.GetStartedAt()),
		FinishedAt:     timePtr(b.GetFinishedAt()),
		CreatedBy:      b.GetCreatedBy(),
		UpdatedBy:      b.GetUpdatedBy(),
		CreatedAt:      b.GetCreatedAt().AsTime(),
		UpdatedAt:      b.GetUpdatedAt().AsTime(),
	}
	if t := b.GetTotals(); t != nil {
		out.Totals = BroadcastTotals{Sent: t.GetSent(), Delivered: t.GetDelivered(), Opened: t.GetOpened(), Clicked: t.GetClicked(), NotSent: t.GetNotSent()}
	}
	if withContent {
		out.Content = document(b.GetContentJson())
	}
	return out
}

func checksFromProto(in []*emailv1.BroadcastCheck) []BroadcastCheck {
	out := make([]BroadcastCheck, 0, len(in))
	for _, c := range in {
		out = append(out, BroadcastCheck{Key: c.GetKey(), Level: c.GetLevel(), Message: c.GetMessage(), BlockID: c.GetBlockId()})
	}
	return out
}

func funnelFromProto(f *emailv1.BroadcastFunnel) BroadcastFunnel {
	return BroadcastFunnel{
		Sent:          f.GetSent(),
		Delivered:     f.GetDelivered(),
		Opened:        f.GetOpened(),
		Clicked:       f.GetClicked(),
		DeliveredRate: f.GetDeliveredRate(),
		OpenRate:      f.GetOpenRate(),
		ClickRate:     f.GetClickRate(),
	}
}

func problemsFromProto(p *emailv1.BroadcastProblems) BroadcastProblems {
	return BroadcastProblems{
		Unsubscribed:    p.GetUnsubscribed(),
		Bounced:         p.GetBounced(),
		Complained:      p.GetComplained(),
		UnsubscribeRate: p.GetUnsubscribeRate(),
		BounceRate:      p.GetBounceRate(),
		ComplaintRate:   p.GetComplaintRate(),
	}
}

func reportFromProto(r *emailv1.GetBroadcastReportResponse) BroadcastReport {
	ns := r.GetNotSent()
	out := BroadcastReport{
		Broadcast: broadcastFromProto(r.GetBroadcast(), false),
		Funnel:    funnelFromProto(r.GetFunnel()),
		Problems:  problemsFromProto(r.GetProblems()),
		NotSent: BroadcastNotSent{
			TopicOff: ns.GetTopicOff(), Suppressed: ns.GetSuppressed(), Unconfirmed: ns.GetUnconfirmed(),
			Stopped: ns.GetStopped(), Failed: ns.GetFailed(),
		},
		Opens: make([]OpenBucket, 0, len(r.GetOpens())),
		Links: make([]LinkClicks, 0, len(r.GetLinks())),
		Tiers: make([]TierRow, 0, len(r.GetTiers())),
	}
	for _, o := range r.GetOpens() {
		out.Opens = append(out.Opens, OpenBucket{Start: o.GetStart().AsTime(), Opens: o.GetOpens()})
	}
	for _, l := range r.GetLinks() {
		out.Links = append(out.Links, LinkClicks{URL: l.GetUrl(), Label: l.GetLabel(), Clicks: l.GetClicks(), Rate: l.GetRate()})
	}
	for _, t := range r.GetTiers() {
		out.Tiers = append(out.Tiers, TierRow{
			TierID: t.GetTierId(), TierName: t.GetTierName(), Sent: t.GetSent(), Opened: t.GetOpened(),
			Clicked: t.GetClicked(), Unsubscribed: t.GetUnsubscribed(),
		})
	}
	if p := r.GetPrevious(); p != nil {
		out.Previous = &BroadcastComparison{
			BroadcastID: p.GetBroadcastId(),
			Name:        p.GetName(),
			StartedAt:   timePtr(p.GetStartedAt()),
			Funnel:      funnelFromProto(p.GetFunnel()),
			Problems:    problemsFromProto(p.GetProblems()),
		}
	}
	return out
}

func sentEmailFromProto(e *emailv1.SentEmail) SentEmail {
	return SentEmail{
		EmailSummary:  ogenemail.SummaryFromProto(e.GetEmail()),
		Source:        e.GetSource(),
		BroadcastID:   e.GetBroadcastId(),
		BroadcastName: e.GetBroadcastName(),
		Subject:       e.GetSubject(),
		ContactID:     e.GetContactId(),
		ContactName:   e.GetContactName(),
		WorkspaceName: e.GetWorkspaceName(),
	}
}

func imageFromProto(i *emailv1.EmailImage) EmailImage {
	return EmailImage{
		ID:          i.GetId(),
		URL:         i.GetUrl(),
		Width:       i.GetWidth(),
		Height:      i.GetHeight(),
		Bytes:       i.GetBytes(),
		ContentType: i.GetContentType(),
		Alt:         i.GetAlt(),
		UploadedBy:  i.GetUploadedBy(),
		CreatedAt:   i.GetCreatedAt().AsTime(),
	}
}

func savedBlockFromProto(b *emailv1.SavedBlock) SavedBlock {
	return SavedBlock{
		ID:          b.GetId(),
		Name:        b.GetName(),
		Description: b.GetDescription(),
		Blocks:      document(b.GetBlocksJson()),
		UsedIn:      b.GetUsedIn(),
		CreatedBy:   b.GetCreatedBy(),
		CreatedAt:   b.GetCreatedAt().AsTime(),
		UpdatedAt:   b.GetUpdatedAt().AsTime(),
	}
}

func releaseFromProto(r *emailv1.Release) Release {
	return Release{
		Number:      r.GetNumber(),
		Title:       r.GetTitle(),
		Summary:     r.GetSummary(),
		Date:        r.GetDate(),
		CoverURL:    r.GetCoverUrl(),
		Highlights:  r.GetHighlights(),
		Fixes:       r.GetFixes(),
		BroadcastID: r.GetBroadcastId(),
	}
}

func timestampOrNil(t *time.Time) *timestamppb.Timestamp {
	if t == nil {
		return nil
	}
	return timestamppb.New(*t)
}
