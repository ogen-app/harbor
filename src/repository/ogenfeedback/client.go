// Package ogenfeedback is Harbor's gRPC client for Ogen's internal
// FeedbackAdminService: the beta feedback inbox across every workspace, its
// triage writes (status, duplicates, assignee, tags, replies and notes),
// Insights and the feedback settings.
//
// Like the other Ogen clients it shares the listener and bearer token, and it
// is best-effort: an unconfigured client is nil and every method returns
// ErrUnavailable, which the handler renders as a soft "unavailable" state.
// Every write carries the actor Harbor took from the operator's session.
package ogenfeedback

import (
	"context"
	"errors"
	"fmt"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/types/known/timestamppb"

	feedbackv1 "github.com/ogen-app/harbor/gen/feedback/v1"
)

// ErrUnavailable is returned by every method on a nil (unconfigured) client.
var ErrUnavailable = errors.New("ogen feedback-admin service not configured")

const (
	defaultTimeout = 10 * time.Second
	// insightsTimeout is longer: Insights aggregates over the whole inbox.
	insightsTimeout = 20 * time.Second
)

// Actor is who made a write. Harbor sends kind "admin" with the signed-in
// operator's email and name.
type Actor struct {
	Kind  string `json:"kind"`
	Email string `json:"email"`
	Name  string `json:"name"`
}

// Filter selects inbox items. Empty fields don't filter.
type Filter struct {
	Statuses        []string
	Types           []string
	Sources         []string
	TenantID        string
	TierIDs         []string
	GroupIDs        []string
	Assignee        string // an email, or "none" for unassigned
	HasIssue        *bool
	IssueKey        string
	IssueStateTypes []string
	HasAttachments  *bool
	RatingMin       int32 // 1-5, 0 = no bound
	RatingMax       int32
	Query           string
	From            *time.Time
	To              *time.Time // exclusive
	Tags            []string   // items carrying any of them
}

type Group struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type Workspace struct {
	TenantID string  `json:"tenantId"`
	Name     string  `json:"name"`
	Slug     string  `json:"slug"`
	TierID   string  `json:"tierId"`
	TierName string  `json:"tierName"`
	Groups   []Group `json:"groups"`
}

type Tester struct {
	UserID    string `json:"userId"`
	AccountID string `json:"accountId"`
	Name      string `json:"name"`
	Email     string `json:"email"`
	Role      string `json:"role"` // owner | member; '' when removed
	Removed   bool   `json:"removed"`
}

// IssueLink is a Linear issue an item is linked to, as Harbor last synced it.
type IssueLink struct {
	Provider  string     `json:"provider"`
	IssueID   string     `json:"issueId"`
	Key       string     `json:"key"`
	URL       string     `json:"url"`
	Title     string     `json:"title"`
	StateType string     `json:"stateType"`
	StateName string     `json:"stateName"`
	SyncedAt  *time.Time `json:"syncedAt"`
}

// Summary is an inbox row.
type Summary struct {
	ID             string      `json:"id"`
	Number         int64       `json:"number"`
	DisplayID      string      `json:"displayId"` // FB-<number>
	Type           string      `json:"type"`
	Source         string      `json:"source"`
	Title          string      `json:"title"`
	Status         string      `json:"status"`
	Rating         int32       `json:"rating"` // 1-5, 0 = none
	HasAttachments bool        `json:"hasAttachments"`
	Tester         Tester      `json:"tester"`
	Workspace      Workspace   `json:"workspace"`
	AssigneeEmail  string      `json:"assigneeEmail"`
	IssueLinks     []IssueLink `json:"issueLinks"`
	Tags           []string    `json:"tags"`
	MergedIntoID   string      `json:"mergedIntoId"`
	CreatedAt      time.Time   `json:"createdAt"`
	UpdatedAt      time.Time   `json:"updatedAt"`
	ClosedAt       *time.Time  `json:"closedAt"`
}

type Attachment struct {
	ID        string     `json:"id"`
	Kind      string     `json:"kind"` // image | video | file
	Name      string     `json:"name"`
	MimeType  string     `json:"mimeType"`
	SizeBytes int64      `json:"sizeBytes"`
	URL       string     `json:"url"`
	Purged    bool       `json:"purged"`
	CreatedAt time.Time  `json:"createdAt"`
	PurgedAt  *time.Time `json:"purgedAt"`
}

// Feedback is one item in full.
type Feedback struct {
	Summary            Summary        `json:"summary"`
	Message            string         `json:"message"`
	Details            map[string]any `json:"details"`
	Context            map[string]any `json:"context"`
	PromptKey          string         `json:"promptKey"`
	AssistantMessageID string         `json:"assistantMessageId"`
	Attachments        []Attachment   `json:"attachments"`
	TesterSeenAt       *time.Time     `json:"testerSeenAt"`
	FirstReplyAt       *time.Time     `json:"firstReplyAt"`
}

// Message is a reply to the tester or an internal note.
type Message struct {
	ID          string     `json:"id"`
	FeedbackID  string     `json:"feedbackId"`
	Body        string     `json:"body"`
	Internal    bool       `json:"internal"`
	AuthorEmail string     `json:"authorEmail"`
	AuthorName  string     `json:"authorName"`
	AuthorLabel string     `json:"authorLabel"`
	CreatedAt   time.Time  `json:"createdAt"`
	EditedAt    *time.Time `json:"editedAt"`
}

type Event struct {
	ID         string         `json:"id"`
	Kind       string         `json:"kind"`
	FromStatus string         `json:"fromStatus"`
	ToStatus   string         `json:"toStatus"`
	Reason     string         `json:"reason"`
	Actor      Actor          `json:"actor"`
	Details    map[string]any `json:"details"`
	CreatedAt  time.Time      `json:"createdAt"`
}

// TimelineEntry is a message or an event; exactly one is set.
type TimelineEntry struct {
	Message *Message `json:"message,omitempty"`
	Event   *Event   `json:"event,omitempty"`
}

type Reporter struct {
	Tester        Tester    `json:"tester"`
	Workspace     Workspace `json:"workspace"`
	FeedbackCount int32     `json:"feedbackCount"`
	OpenCount     int32     `json:"openCount"`
}

// Detail is an item with its timeline (internal notes included), the items
// merged into it, the root it was merged into, and its reporter.
type Detail struct {
	Feedback    Feedback        `json:"feedback"`
	Timeline    []TimelineEntry `json:"timeline"`
	Duplicates  []Summary       `json:"duplicates"`
	DuplicateOf *Summary        `json:"duplicateOf"`
	Reporter    Reporter        `json:"reporter"`
}

type ListResult struct {
	Items         []Summary `json:"items"`
	NextPageToken string    `json:"nextPageToken"`
}

type Counts struct {
	Counts map[string]int32 `json:"counts"` // status -> items
	Total  int32            `json:"total"`
}

type Skipped struct {
	ID     string `json:"id"`
	Reason string `json:"reason"`
}

// BulkResult is what a write over several items changed and skipped.
type BulkResult struct {
	Updated []Summary `json:"updated"`
	Skipped []Skipped `json:"skipped"`
	Root    *Summary  `json:"root,omitempty"` // MarkDuplicate: the original
}

// MessageInput is a reply or note, optionally moving the item in the same
// write.
type MessageInput struct {
	FeedbackID string
	Body       string
	Internal   bool
	NextStatus string
	Reason     string
	Silent     bool
}

type MessageResult struct {
	Message  Message `json:"message"`
	Feedback Summary `json:"feedback"`
}

// InsightsQuery is the range and scope Insights reads; nil times take Ogen's
// defaults (the last 30 days).
type InsightsQuery struct {
	From     *time.Time
	To       *time.Time
	GroupIDs []string
	TierIDs  []string
	Types    []string
}

type Count struct {
	Key   string `json:"key"`
	Count int32  `json:"count"`
}

type Week struct {
	WeekStart time.Time        `json:"weekStart"`
	Counts    map[string]int32 `json:"counts"` // type -> items
}

type WorkspaceCount struct {
	TenantID  string           `json:"tenantId"`
	Name      string           `json:"name"`
	Count     int32            `json:"count"`
	ByType    map[string]int32 `json:"byType"`
	AvgRating float64          `json:"avgRating"`
}

type IssueCount struct {
	Key       string `json:"key"`
	Title     string `json:"title"`
	URL       string `json:"url"`
	StateType string `json:"stateType"`
	Testers   int32  `json:"testers"`
	OpenItems int32  `json:"openItems"`
}

type Insights struct {
	Open                    int32            `json:"open"`
	New                     int32            `json:"new"`
	Received                int32            `json:"received"`
	ReceivedPrevious        int32            `json:"receivedPrevious"`
	Closed                  int32            `json:"closed"`
	ClosedWithReply         int32            `json:"closedWithReply"`
	MedianFirstReplySeconds int64            `json:"medianFirstReplySeconds"`
	AvgRating               float64          `json:"avgRating"`
	RatingCount             int32            `json:"ratingCount"`
	ByGroup                 []Count          `json:"byGroup"`
	Weekly                  []Week           `json:"weekly"`
	BySource                []Count          `json:"bySource"`
	TopTags                 []Count          `json:"topTags"`
	RejectReasons           []Count          `json:"rejectReasons"`
	TopWorkspaces           []WorkspaceCount `json:"topWorkspaces"`
	TopIssues               []IssueCount     `json:"topIssues"`
}

// Settings are the feedback settings, read and written whole.
type Settings struct {
	Prompts                 map[string]bool `json:"prompts"`
	AssistantThumbs         bool            `json:"assistantThumbs"`
	AttachmentRetentionDays int32           `json:"attachmentRetentionDays"`
	SignAs                  string          `json:"signAs"`
	UpdatedAt               *time.Time      `json:"updatedAt"`
}

type AttachmentURL struct {
	URL       string     `json:"url"`
	ExpiresAt *time.Time `json:"expiresAt"`
}

// Client is a thin wrapper over the generated FeedbackAdminServiceClient.
type Client struct {
	conn    *grpc.ClientConn
	rpc     feedbackv1.FeedbackAdminServiceClient
	timeout time.Duration
}

// New dials Ogen's internal gRPC surface. Either addr or token empty returns
// (nil, nil): a nil client that reports ErrUnavailable. grpc.NewClient
// connects lazily, so this never blocks on Ogen being up.
func New(addr, token string) (*Client, error) {
	if addr == "" || token == "" {
		return nil, nil
	}
	conn, err := grpc.NewClient(
		addr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithChainUnaryInterceptor(bearerTokenInterceptor(token)),
	)
	if err != nil {
		return nil, fmt.Errorf("ogenfeedback: dial %q: %w", addr, err)
	}
	return &Client{conn: conn, rpc: feedbackv1.NewFeedbackAdminServiceClient(conn), timeout: defaultTimeout}, nil
}

// Close releases the underlying connection. Safe on a nil client.
func (c *Client) Close() error {
	if c == nil || c.conn == nil {
		return nil
	}
	return c.conn.Close()
}

// call runs one RPC under the client's timeout, or d when it is set.
func call[T any](ctx context.Context, c *Client, d time.Duration, rpc func(context.Context) (T, error)) (T, error) {
	if c == nil {
		var zero T
		return zero, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, max(d, c.timeout))
	defer cancel()
	return rpc(ctx)
}

// List returns one page of the inbox.
func (c *Client) List(ctx context.Context, f Filter, sort string, pageSize int32, pageToken string) (ListResult, error) {
	return call(ctx, c, 0, func(ctx context.Context) (ListResult, error) {
		resp, err := c.rpc.ListFeedback(ctx, &feedbackv1.ListFeedbackRequest{
			Filter: filterToProto(f), Sort: sort, PageSize: pageSize, PageToken: pageToken,
		})
		if err != nil {
			return ListResult{}, err
		}
		return ListResult{Items: summaries(resp.GetItems()), NextPageToken: resp.GetNextPageToken()}, nil
	})
}

// CountByStatus counts the items f selects per status, ignoring its statuses.
func (c *Client) CountByStatus(ctx context.Context, f Filter) (Counts, error) {
	return call(ctx, c, 0, func(ctx context.Context) (Counts, error) {
		resp, err := c.rpc.CountByStatus(ctx, &feedbackv1.CountByStatusRequest{Filter: filterToProto(f)})
		if err != nil {
			return Counts{}, err
		}
		return Counts{Counts: orEmpty(resp.GetCounts()), Total: resp.GetTotal()}, nil
	})
}

// Get reads one item by id, or by number when id is empty.
func (c *Client) Get(ctx context.Context, id string, number int64) (Detail, error) {
	return call(ctx, c, 0, func(ctx context.Context) (Detail, error) {
		req := &feedbackv1.GetFeedbackRequest{Key: &feedbackv1.GetFeedbackRequest_Id{Id: id}}
		if id == "" {
			req.Key = &feedbackv1.GetFeedbackRequest_Number{Number: number}
		}
		resp, err := c.rpc.GetFeedback(ctx, req)
		if err != nil {
			return Detail{}, err
		}
		return detailFromProto(resp), nil
	})
}

// SetStatus moves items to a status other than duplicate.
func (c *Client) SetStatus(ctx context.Context, ids []string, status, reason, message string, silent bool, a Actor) (BulkResult, error) {
	return call(ctx, c, 0, func(ctx context.Context) (BulkResult, error) {
		resp, err := c.rpc.SetStatus(ctx, &feedbackv1.SetStatusRequest{
			Ids: ids, Status: status, Reason: reason, Message: message, Silent: silent, Actor: actorToProto(a),
		})
		if err != nil {
			return BulkResult{}, err
		}
		return bulk(resp.GetUpdated(), resp.GetSkipped()), nil
	})
}

// MarkDuplicate merges items into an original, followed to its root.
func (c *Client) MarkDuplicate(ctx context.Context, ids []string, originalID string, silent bool, a Actor) (BulkResult, error) {
	return call(ctx, c, 0, func(ctx context.Context) (BulkResult, error) {
		resp, err := c.rpc.MarkDuplicate(ctx, &feedbackv1.MarkDuplicateRequest{
			Ids: ids, OriginalId: originalID, Silent: silent, Actor: actorToProto(a),
		})
		if err != nil {
			return BulkResult{}, err
		}
		out := bulk(resp.GetUpdated(), resp.GetSkipped())
		if r := resp.GetRoot(); r != nil {
			out.Root = new(summaryFromProto(r))
		}
		return out, nil
	})
}

// Assign sets the assignee of items; an empty email clears it.
func (c *Client) Assign(ctx context.Context, ids []string, assigneeEmail string, a Actor) (BulkResult, error) {
	return call(ctx, c, 0, func(ctx context.Context) (BulkResult, error) {
		resp, err := c.rpc.Assign(ctx, &feedbackv1.AssignRequest{Ids: ids, AssigneeEmail: assigneeEmail, Actor: actorToProto(a)})
		if err != nil {
			return BulkResult{}, err
		}
		return bulk(resp.GetUpdated(), resp.GetSkipped()), nil
	})
}

// SetTags replaces an item's tags.
func (c *Client) SetTags(ctx context.Context, id string, tags []string, a Actor) (Summary, error) {
	return call(ctx, c, 0, func(ctx context.Context) (Summary, error) {
		resp, err := c.rpc.SetTags(ctx, &feedbackv1.SetTagsRequest{Id: id, Tags: tags, Actor: actorToProto(a)})
		if err != nil {
			return Summary{}, err
		}
		return summaryFromProto(resp.GetFeedback()), nil
	})
}

// AddMessage adds a reply or note, optionally moving the item.
func (c *Client) AddMessage(ctx context.Context, in MessageInput, a Actor) (MessageResult, error) {
	return call(ctx, c, 0, func(ctx context.Context) (MessageResult, error) {
		resp, err := c.rpc.AddMessage(ctx, &feedbackv1.AddMessageRequest{
			FeedbackId: in.FeedbackID, Body: in.Body, Internal: in.Internal,
			NextStatus: in.NextStatus, Reason: in.Reason, Silent: in.Silent, Actor: actorToProto(a),
		})
		if err != nil {
			return MessageResult{}, err
		}
		return MessageResult{Message: messageFromProto(resp.GetMessage()), Feedback: summaryFromProto(resp.GetFeedback())}, nil
	})
}

// EditMessage edits a reply or note, by its author within Ogen's window.
func (c *Client) EditMessage(ctx context.Context, id, body string, a Actor) (Message, error) {
	return call(ctx, c, 0, func(ctx context.Context) (Message, error) {
		resp, err := c.rpc.EditMessage(ctx, &feedbackv1.EditMessageRequest{MessageId: id, Body: body, Actor: actorToProto(a)})
		if err != nil {
			return Message{}, err
		}
		return messageFromProto(resp.GetMessage()), nil
	})
}

// LinkMode is how SetIssueLinks treats an item's existing links.
type LinkMode string

const (
	LinksAdd     LinkMode = "add"     // add these, or update their snapshot
	LinksRemove  LinkMode = "remove"  // drop these, matched on issue id
	LinksReplace LinkMode = "replace" // these become the item's only links
)

// SetIssueLinks records the Linear issues items are linked to, as Harbor
// last saw them.
func (c *Client) SetIssueLinks(ctx context.Context, ids []string, links []IssueLink, mode LinkMode, a Actor) (BulkResult, error) {
	return call(ctx, c, 0, func(ctx context.Context) (BulkResult, error) {
		pl := make([]*feedbackv1.IssueLink, 0, len(links))
		for _, l := range links {
			pl = append(pl, &feedbackv1.IssueLink{
				Provider: l.Provider, IssueId: l.IssueID, Key: l.Key, Url: l.URL, Title: l.Title,
				StateType: l.StateType, StateName: l.StateName, SyncedAt: tsPtr(l.SyncedAt),
			})
		}
		resp, err := c.rpc.SetIssueLinks(ctx, &feedbackv1.SetIssueLinksRequest{
			FeedbackIds: ids, Links: pl, Mode: string(mode), Actor: actorToProto(a),
		})
		if err != nil {
			return BulkResult{}, err
		}
		return bulk(resp.GetUpdated(), resp.GetSkipped()), nil
	})
}

// GetInsights reads the inbox numbers for a range.
func (c *Client) GetInsights(ctx context.Context, q InsightsQuery) (Insights, error) {
	return call(ctx, c, insightsTimeout, func(ctx context.Context) (Insights, error) {
		resp, err := c.rpc.GetInsights(ctx, &feedbackv1.GetInsightsRequest{
			From: tsPtr(q.From), To: tsPtr(q.To), GroupIds: q.GroupIDs, TierIds: q.TierIDs, Types: q.Types,
		})
		if err != nil {
			return Insights{}, err
		}
		return insightsFromProto(resp.GetInsights()), nil
	})
}

// GetSettings reads the feedback settings.
func (c *Client) GetSettings(ctx context.Context) (Settings, error) {
	return call(ctx, c, 0, func(ctx context.Context) (Settings, error) {
		resp, err := c.rpc.GetSettings(ctx, &feedbackv1.GetSettingsRequest{})
		if err != nil {
			return Settings{}, err
		}
		return settingsFromProto(resp.GetSettings()), nil
	})
}

// UpdateSettings replaces the feedback settings.
func (c *Client) UpdateSettings(ctx context.Context, s Settings, a Actor) (Settings, error) {
	return call(ctx, c, 0, func(ctx context.Context) (Settings, error) {
		resp, err := c.rpc.UpdateSettings(ctx, &feedbackv1.UpdateSettingsRequest{
			Settings: &feedbackv1.FeedbackSettings{
				Prompts: s.Prompts, AssistantThumbs: s.AssistantThumbs,
				AttachmentRetentionDays: s.AttachmentRetentionDays, SignAs: s.SignAs,
			},
			Actor: actorToProto(a),
		})
		if err != nil {
			return Settings{}, err
		}
		return settingsFromProto(resp.GetSettings()), nil
	})
}

// GetAttachmentURL mints a fresh signed URL for an attachment.
func (c *Client) GetAttachmentURL(ctx context.Context, id string) (AttachmentURL, error) {
	return call(ctx, c, 0, func(ctx context.Context) (AttachmentURL, error) {
		resp, err := c.rpc.GetAttachmentURL(ctx, &feedbackv1.GetAttachmentURLRequest{AttachmentId: id})
		if err != nil {
			return AttachmentURL{}, err
		}
		return AttachmentURL{URL: resp.GetUrl(), ExpiresAt: timePtr(resp.GetExpiresAt())}, nil
	})
}

// bearerTokenInterceptor injects `authorization: Bearer <token>` into the
// outgoing metadata of every unary call. The token is never logged.
func bearerTokenInterceptor(token string) grpc.UnaryClientInterceptor {
	bearer := "Bearer " + token
	return func(ctx context.Context, method string, req, reply any, cc *grpc.ClientConn, invoker grpc.UnaryInvoker, opts ...grpc.CallOption) error {
		ctx = metadata.AppendToOutgoingContext(ctx, "authorization", bearer)
		return invoker(ctx, method, req, reply, cc, opts...)
	}
}

// timePtr converts an optional proto timestamp to *time.Time; nil and the zero
// timestamp both map to nil.
func timePtr(ts *timestamppb.Timestamp) *time.Time {
	if ts == nil || (ts.GetSeconds() == 0 && ts.GetNanos() == 0) {
		return nil
	}
	return new(ts.AsTime())
}

func tsPtr(t *time.Time) *timestamppb.Timestamp {
	if t == nil {
		return nil
	}
	return timestamppb.New(*t)
}
