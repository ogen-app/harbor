// Package ogenmarketing is Harbor's gRPC client for Ogen's internal
// MarketingAdminService (email.v1): the marketing email behind the
// Audience, Broadcasts, Journeys and Sent log pages. Contacts and their
// per-topic choices, topics, suppressions, lists and segments, the CSV
// import, broadcasts with their images, saved blocks and reports, and
// journeys with their versions and people all live in Ogen; Harbor reads
// them and sends the operator's writes with their email as actor_email.
//
// Like the other Ogen admin clients it shares OGEN_GRPC_ADDR/OGEN_GRPC_TOKEN
// and is best-effort: an unconfigured client is nil and every method returns
// ErrUnavailable, which the handler renders as the soft "unavailable" state.
// The bearer token goes into outgoing metadata and is never logged.
package ogenmarketing

import (
	"context"
	"errors"
	"fmt"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"

	emailv1 "github.com/ogen-app/harbor/gen/email/v1"
)

// ErrUnavailable is returned by every method on a nil (unconfigured) client.
var ErrUnavailable = errors.New("ogen marketing-admin service not configured")

const (
	defaultTimeout = 10 * time.Second
	// importTimeout covers parsing and checking a whole CSV, and on commit
	// writing every contact.
	importTimeout = time.Minute
	// MaxCSVBytes is the largest file the import RPCs take.
	MaxCSVBytes = 10 << 20
	// maxMessageBytes is the message limit for both directions. An import
	// request carries the whole file plus a few fields, and marketing.proto
	// asks callers that set a send limit to allow at least 11 MiB.
	maxMessageBytes = 12 << 20
)

// Client wraps the generated MarketingAdminServiceClient. A nil *Client is the
// unconfigured state.
type Client struct {
	conn    *grpc.ClientConn
	rpc     emailv1.MarketingAdminServiceClient
	timeout time.Duration
}

// New dials Ogen's internal listener. It returns (nil, nil) when addr or token
// is empty. grpc.NewClient connects lazily, so this never blocks on Ogen.
func New(addr, token string) (*Client, error) {
	if addr == "" || token == "" {
		return nil, nil
	}
	conn, err := grpc.NewClient(
		addr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithChainUnaryInterceptor(bearerTokenInterceptor(token)),
		grpc.WithDefaultCallOptions(
			grpc.MaxCallRecvMsgSize(maxMessageBytes),
			grpc.MaxCallSendMsgSize(maxMessageBytes),
		),
	)
	if err != nil {
		return nil, fmt.Errorf("ogenmarketing: dial %q: %w", addr, err)
	}
	return &Client{conn: conn, rpc: emailv1.NewMarketingAdminServiceClient(conn), timeout: defaultTimeout}, nil
}

// Close releases the connection. Safe on a nil client.
func (c *Client) Close() error {
	if c == nil || c.conn == nil {
		return nil
	}
	return c.conn.Close()
}

// ── Contacts ─────────────────────────────────────────────────────────────────

// ListContacts returns one page of contacts, newest first.
func (c *Client) ListContacts(ctx context.Context, q ContactQuery, pageSize int32, pageToken string) (ContactPage, error) {
	if c == nil {
		return ContactPage{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ListContacts(ctx, &emailv1.ListContactsRequest{
		Conditions: conditionsToProto(q.Conditions),
		Query:      q.Query,
		AudienceId: q.AudienceID,
		PageSize:   pageSize,
		PageToken:  pageToken,
	})
	if err != nil {
		return ContactPage{}, err
	}
	return ContactPage{Items: contactsFromProto(resp.GetContacts()), NextPageToken: resp.GetNextPageToken()}, nil
}

// CountContacts counts the contacts ListContacts would return, and how many of
// them each active topic reaches.
func (c *Client) CountContacts(ctx context.Context, q ContactQuery) (ContactCount, error) {
	if c == nil {
		return ContactCount{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.CountContacts(ctx, &emailv1.CountContactsRequest{
		Conditions: conditionsToProto(q.Conditions),
		Query:      q.Query,
		AudienceId: q.AudienceID,
	})
	if err != nil {
		return ContactCount{}, err
	}
	return ContactCount{Total: resp.GetTotal(), Topics: reachFromProto(resp.GetTopics())}, nil
}

// GetContact returns one contact with its lists, suppressions and last
// marketing emails. NotFound for an unknown id.
func (c *Client) GetContact(ctx context.Context, id string) (ContactDetail, error) {
	if c == nil {
		return ContactDetail{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.GetContact(ctx, &emailv1.GetContactRequest{Id: id})
	if err != nil {
		return ContactDetail{}, err
	}
	return contactDetailFromProto(resp), nil
}

// UpdateContactTopics turns the named topics on or off; others are unchanged.
func (c *Client) UpdateContactTopics(ctx context.Context, id string, topics map[string]bool, actor string) (Contact, error) {
	if c == nil {
		return Contact{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.UpdateContactTopics(ctx, &emailv1.UpdateContactTopicsRequest{Id: id, Topics: topics, ActorEmail: actor})
	if err != nil {
		return Contact{}, err
	}
	return contactFromProto(resp.GetContact()), nil
}

// SetContactWeeklyReport turns the weekly report on or off for one workspace
// the contact owns.
func (c *Client) SetContactWeeklyReport(ctx context.Context, id, tenantID string, on bool, actor string) (Contact, error) {
	if c == nil {
		return Contact{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.SetContactWeeklyReport(ctx, &emailv1.SetContactWeeklyReportRequest{Id: id, TenantId: tenantID, On: on, ActorEmail: actor})
	if err != nil {
		return Contact{}, err
	}
	return contactFromProto(resp.GetContact()), nil
}

// UnsubscribeContactFromAll suppresses the address for all marketing email.
func (c *Client) UnsubscribeContactFromAll(ctx context.Context, id, actor string) (Contact, error) {
	if c == nil {
		return Contact{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.UnsubscribeContactFromAll(ctx, &emailv1.UnsubscribeContactFromAllRequest{Id: id, ActorEmail: actor})
	if err != nil {
		return Contact{}, err
	}
	return contactFromProto(resp.GetContact()), nil
}

// AddContactsToList adds contacts to a static list and returns how many were
// new to it. A segment or synced list answers FailedPrecondition.
func (c *Client) AddContactsToList(ctx context.Context, audienceID string, contactIDs []string, actor string) (int32, error) {
	if c == nil {
		return 0, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.AddContactsToList(ctx, &emailv1.AddContactsToListRequest{AudienceId: audienceID, ContactIds: contactIDs, ActorEmail: actor})
	if err != nil {
		return 0, err
	}
	return resp.GetAdded(), nil
}

// RemoveContactsFromList removes contacts from a static list.
func (c *Client) RemoveContactsFromList(ctx context.Context, audienceID string, contactIDs []string, actor string) (int32, error) {
	if c == nil {
		return 0, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.RemoveContactsFromList(ctx, &emailv1.RemoveContactsFromListRequest{AudienceId: audienceID, ContactIds: contactIDs, ActorEmail: actor})
	if err != nil {
		return 0, err
	}
	return resp.GetRemoved(), nil
}

// ── Topics ───────────────────────────────────────────────────────────────────

// ListTopics returns every topic in position order, archived ones last.
func (c *Client) ListTopics(ctx context.Context) ([]Topic, error) {
	if c == nil {
		return nil, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ListTopics(ctx, &emailv1.ListTopicsRequest{})
	if err != nil {
		return nil, err
	}
	out := make([]Topic, 0, len(resp.GetTopics()))
	for _, t := range resp.GetTopics() {
		out = append(out, topicFromProto(t))
	}
	return out, nil
}

// CreateTopic adds a topic. AlreadyExists when the key is taken.
func (c *Client) CreateTopic(ctx context.Context, in TopicInput, actor string) (Topic, error) {
	if c == nil {
		return Topic{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.CreateTopic(ctx, &emailv1.CreateTopicRequest{
		Key: in.Key, Name: in.Name, Description: in.Description, SubscribeNew: in.SubscribeNew, ActorEmail: actor,
	})
	if err != nil {
		return Topic{}, err
	}
	return topicFromProto(resp.GetTopic()), nil
}

// UpdateTopic renames, describes or reorders a topic. subscribe_new is fixed
// at creation, so in.SubscribeNew is ignored.
func (c *Client) UpdateTopic(ctx context.Context, key string, in TopicInput, actor string) (Topic, error) {
	if c == nil {
		return Topic{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.UpdateTopic(ctx, &emailv1.UpdateTopicRequest{
		Key: key, Name: in.Name, Description: in.Description, Position: in.Position, ActorEmail: actor,
	})
	if err != nil {
		return Topic{}, err
	}
	return topicFromProto(resp.GetTopic()), nil
}

// ArchiveTopic hides a topic from preferences and stops sends that name it.
func (c *Client) ArchiveTopic(ctx context.Context, key, actor string) (Topic, error) {
	if c == nil {
		return Topic{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ArchiveTopic(ctx, &emailv1.ArchiveTopicRequest{Key: key, ActorEmail: actor})
	if err != nil {
		return Topic{}, err
	}
	return topicFromProto(resp.GetTopic()), nil
}

// ── Suppressions ─────────────────────────────────────────────────────────────

// ListSuppressions returns one page of suppressions, newest first. scope is
// marketing, all or "" for both.
func (c *Client) ListSuppressions(ctx context.Context, query, scope string, pageSize int32, pageToken string) (SuppressionPage, error) {
	if c == nil {
		return SuppressionPage{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ListSuppressions(ctx, &emailv1.ListSuppressionsRequest{Query: query, Scope: scope, PageSize: pageSize, PageToken: pageToken})
	if err != nil {
		return SuppressionPage{}, err
	}
	return SuppressionPage{Items: suppressionsFromProto(resp.GetSuppressions()), NextPageToken: resp.GetNextPageToken()}, nil
}

// DeleteSuppression removes one suppression: a marketing one resubscribes the
// address, an all one unblocks it.
func (c *Client) DeleteSuppression(ctx context.Context, id, actor string) error {
	if c == nil {
		return ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	_, err := c.rpc.DeleteSuppression(ctx, &emailv1.DeleteSuppressionRequest{Id: id, ActorEmail: actor})
	return err
}

// ── Audiences ────────────────────────────────────────────────────────────────

// ListAudiences returns the lists and segments; kind narrows to one of them.
func (c *Client) ListAudiences(ctx context.Context, kind string) ([]Audience, error) {
	if c == nil {
		return nil, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ListAudiences(ctx, &emailv1.ListAudiencesRequest{Kind: kind})
	if err != nil {
		return nil, err
	}
	return audiencesFromProto(resp.GetAudiences()), nil
}

// GetAudience returns one list or segment.
func (c *Client) GetAudience(ctx context.Context, id string) (Audience, error) {
	if c == nil {
		return Audience{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.GetAudience(ctx, &emailv1.GetAudienceRequest{Id: id})
	if err != nil {
		return Audience{}, err
	}
	return audienceFromProto(resp.GetAudience()), nil
}

// CreateAudience adds a list (optionally synced from a tenant group) or a
// segment (with rules).
func (c *Client) CreateAudience(ctx context.Context, in AudienceInput, actor string) (Audience, error) {
	if c == nil {
		return Audience{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.CreateAudience(ctx, &emailv1.CreateAudienceRequest{
		Name: in.Name, Kind: in.Kind, Rules: rulesToProto(in.Rules), GroupId: in.GroupID, ActorEmail: actor,
	})
	if err != nil {
		return Audience{}, err
	}
	return audienceFromProto(resp.GetAudience()), nil
}

// UpdateAudience replaces the name and, for a segment, the rules.
func (c *Client) UpdateAudience(ctx context.Context, id string, in AudienceInput, actor string) (Audience, error) {
	if c == nil {
		return Audience{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.UpdateAudience(ctx, &emailv1.UpdateAudienceRequest{
		Id: id, Name: in.Name, Rules: rulesToProto(in.Rules), ActorEmail: actor,
	})
	if err != nil {
		return Audience{}, err
	}
	return audienceFromProto(resp.GetAudience()), nil
}

// DeleteAudience removes a list or segment.
func (c *Client) DeleteAudience(ctx context.Context, id, actor string) error {
	if c == nil {
		return ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	_, err := c.rpc.DeleteAudience(ctx, &emailv1.DeleteAudienceRequest{Id: id, ActorEmail: actor})
	return err
}

// PreviewAudience counts unsaved rules, or a saved audience when rules is nil.
func (c *Client) PreviewAudience(ctx context.Context, rules *Rules, audienceID string) (Preview, error) {
	if c == nil {
		return Preview{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	req := &emailv1.PreviewAudienceRequest{}
	if rules != nil {
		req.Target = &emailv1.PreviewAudienceRequest_Rules{Rules: rulesToProto(rules)}
	} else {
		req.Target = &emailv1.PreviewAudienceRequest_AudienceId{AudienceId: audienceID}
	}
	resp, err := c.rpc.PreviewAudience(ctx, req)
	if err != nil {
		return Preview{}, err
	}
	return Preview{
		Count:          resp.GetCount(),
		WorkspaceCount: resp.GetWorkspaceCount(),
		Sample:         contactsFromProto(resp.GetSample()),
		Topics:         reachFromProto(resp.GetTopics()),
	}, nil
}

// ── Import ───────────────────────────────────────────────────────────────────

// PrepareImport reads a CSV's headers, row count and first rows.
func (c *Client) PrepareImport(ctx context.Context, csv []byte) (ImportPreparation, error) {
	if c == nil {
		return ImportPreparation{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, importTimeout)
	defer cancel()

	resp, err := c.rpc.PrepareImport(ctx, &emailv1.PrepareImportRequest{Csv: csv})
	if err != nil {
		return ImportPreparation{}, err
	}
	sample := make([][]string, 0, len(resp.GetSample()))
	for _, r := range resp.GetSample() {
		sample = append(sample, nonNil(r.GetCells()))
	}
	return ImportPreparation{
		Headers:          nonNil(resp.GetHeaders()),
		RowCount:         resp.GetRowCount(),
		Sample:           sample,
		SuggestedMapping: mappingFromProto(resp.GetSuggestedMapping()),
	}, nil
}

// ReviewImport is a dry run of CommitImport.
func (c *Client) ReviewImport(ctx context.Context, csv []byte, mapping ImportMapping) (ImportReview, error) {
	if c == nil {
		return ImportReview{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, importTimeout)
	defer cancel()

	resp, err := c.rpc.ReviewImport(ctx, &emailv1.ReviewImportRequest{Csv: csv, Mapping: mappingToProto(mapping)})
	if err != nil {
		return ImportReview{}, err
	}
	problems := make([]ImportProblem, 0, len(resp.GetProblems()))
	for _, p := range resp.GetProblems() {
		problems = append(problems, ImportProblem{Row: p.GetRow(), Value: p.GetValue(), Reason: p.GetReason()})
	}
	return ImportReview{
		NewCount:        resp.GetNewCount(),
		ExistingCount:   resp.GetExistingCount(),
		SuppressedCount: resp.GetSuppressedCount(),
		InvalidCount:    resp.GetInvalidCount(),
		Problems:        problems,
	}, nil
}

// CommitImport writes the contacts, their consent and topics, and the list.
// Repeating it is safe.
func (c *Client) CommitImport(ctx context.Context, csv []byte, in ImportCommit, actor string) (ImportResult, error) {
	if c == nil {
		return ImportResult{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, importTimeout)
	defer cancel()

	resp, err := c.rpc.CommitImport(ctx, &emailv1.CommitImportRequest{
		Csv:              csv,
		Mapping:          mappingToProto(in.Mapping),
		Consent:          &emailv1.Consent{Method: in.Consent.Method, Statement: in.Consent.Statement},
		Topics:           in.Topics,
		ListId:           in.ListID,
		NewListName:      in.NewListName,
		SkipConfirmation: in.SkipConfirmation,
		ActorEmail:       actor,
	})
	if err != nil {
		return ImportResult{}, err
	}
	return ImportResult{
		Created:           resp.GetCreated(),
		Existing:          resp.GetExisting(),
		Suppressed:        resp.GetSuppressed(),
		Invalid:           resp.GetInvalid(),
		ConfirmationsSent: resp.GetConfirmationsSent(),
		ListID:            resp.GetListId(),
	}, nil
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
