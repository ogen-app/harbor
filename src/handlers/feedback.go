package handlers

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gofiber/fiber/v2"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/ogen-app/harbor/src/logging"
	"github.com/ogen-app/harbor/src/models"
	"github.com/ogen-app/harbor/src/repository/harbor"
	"github.com/ogen-app/harbor/src/repository/ogenfeedback"
)

// Shape limits Harbor checks before calling Ogen; Ogen owns the business rules.
const (
	maxFeedbackIDs     = 100
	maxFeedbackTags    = 10
	maxFeedbackMessage = 10_000
)

// Operator is the signed-in admin a write is made by.
type Operator struct {
	Email   string
	Name    string
	Picture string // the Google avatar, for issues created "via Ogen Harbor"
}

// OperatorIdentity resolves the signed-in operator's email and name. It is
// always taken from the session, never from the request body.
type OperatorIdentity func(c *fiber.Ctx) (Operator, error)

// NewOperatorIdentity resolves the operator from the session RequireAuth stored.
func NewOperatorIdentity(users harbor.UserRepository) OperatorIdentity {
	return func(c *fiber.Ctx) (Operator, error) {
		s, ok := sessionFrom(c)
		if !ok {
			return Operator{}, fiber.NewError(fiber.StatusUnauthorized, "authentication required")
		}
		u, err := users.GetByID(c.Context(), s.UserID)
		if err != nil {
			return Operator{}, err
		}
		return Operator{Email: u.Email, Name: u.Name, Picture: u.Picture}, nil
	}
}

// AdminDirectory lists the Harbor operators who have signed in;
// harbor.UserRepository implements it.
type AdminDirectory interface {
	List(ctx context.Context) ([]models.User, error)
}

// FeedbackLinks are the outside origins an item's context links into: Ogen's
// app (a reported post) and the Sentry organisation (its trace and replay).
// Empty ones render as plain text.
type FeedbackLinks struct {
	OgenAppURL   string `json:"ogenAppUrl"`
	SentryOrgURL string `json:"sentryOrgUrl"`
}

// FeedbackHandler is the REST surface of the beta feedback inbox: a thin
// adapter over Ogen's FeedbackAdminService that adds the signed-in admin as
// the actor of every write, plus the admins list for the assignee picker, the
// reply templates Harbor stores itself and the links the item page builds.
type FeedbackHandler struct {
	client    *ogenfeedback.Client
	operator  OperatorIdentity
	admins    AdminDirectory
	templates harbor.FeedbackTemplateRepository
	links     FeedbackLinks
}

func NewFeedbackHandler(client *ogenfeedback.Client, operator OperatorIdentity, admins AdminDirectory, templates harbor.FeedbackTemplateRepository, links FeedbackLinks) *FeedbackHandler {
	links.OgenAppURL = strings.TrimRight(links.OgenAppURL, "/")
	links.SentryOrgURL = strings.TrimRight(links.SentryOrgURL, "/")
	return &FeedbackHandler{client: client, operator: operator, admins: admins, templates: templates, links: links}
}

// Register mounts the inbox routes behind auth. The fixed paths come before
// /api/feedback/:ref, which would otherwise claim them.
func (h *FeedbackHandler) Register(app *fiber.App, requireAuth fiber.Handler) {
	app.Get("/api/feedback", requireAuth, h.List)
	app.Get("/api/feedback/counts", requireAuth, h.Counts)
	app.Get("/api/feedback/insights", requireAuth, h.Insights)
	app.Get("/api/feedback/settings", requireAuth, h.Settings)
	app.Put("/api/feedback/settings", requireAuth, h.UpdateSettings)
	app.Get("/api/feedback/admins", requireAuth, h.Admins)
	app.Get("/api/feedback/config", requireAuth, h.Config)
	app.Get("/api/feedback/templates", requireAuth, h.ListTemplates)
	app.Post("/api/feedback/templates", requireAuth, h.CreateTemplate)
	app.Put("/api/feedback/templates/:id", requireAuth, h.UpdateTemplate)
	app.Delete("/api/feedback/templates/:id", requireAuth, h.DeleteTemplate)
	app.Get("/api/feedback/attachments/:id/url", requireAuth, h.AttachmentURL)
	app.Post("/api/feedback/status", requireAuth, h.SetStatus)
	app.Post("/api/feedback/duplicate", requireAuth, h.MarkDuplicate)
	app.Post("/api/feedback/assign", requireAuth, h.Assign)
	app.Patch("/api/feedback/messages/:id", requireAuth, h.EditMessage)
	app.Put("/api/feedback/:id/tags", requireAuth, h.SetTags)
	app.Post("/api/feedback/:id/messages", requireAuth, h.AddMessage)
	app.Get("/api/feedback/:ref", requireAuth, h.Get)
}

type feedbackListResponse struct {
	Available     bool                   `json:"available"`
	Error         string                 `json:"error,omitempty"`
	Items         []ogenfeedback.Summary `json:"items"`
	NextPageToken string                 `json:"nextPageToken"`
}

type feedbackCountsResponse struct {
	Available bool             `json:"available"`
	Error     string           `json:"error,omitempty"`
	Counts    map[string]int32 `json:"counts"`
	Total     int32            `json:"total"`
}

type feedbackInsightsResponse struct {
	Available bool                   `json:"available"`
	Error     string                 `json:"error,omitempty"`
	Insights  *ogenfeedback.Insights `json:"insights"`
}

// List godoc
// @Summary  Page the feedback inbox across every workspace
// @Tags     feedback
// @Produce  json
// @Success  200  {object}  feedbackListResponse
// @Router   /api/feedback [get]
func (h *FeedbackHandler) List(c *fiber.Ctx) error {
	start := time.Now()
	f, err := feedbackFilter(c, true)
	if err != nil {
		return err
	}
	res, err := h.client.List(c.Context(), f, c.Query("sort"), int32(c.QueryInt("pageSize", 0)), c.Query("pageToken"))
	logFeedback(c, start, "ListFeedback", 0, "", err)
	if err != nil {
		if isFeedbackUnavailable(err) {
			return c.JSON(feedbackListResponse{Error: unavailableMessage, Items: []ogenfeedback.Summary{}})
		}
		return mapFeedbackError(err)
	}
	return c.JSON(feedbackListResponse{Available: true, Items: res.Items, NextPageToken: res.NextPageToken})
}

// Counts godoc
// @Summary  Count inbox items per status (the filter's statuses are ignored)
// @Tags     feedback
// @Produce  json
// @Success  200  {object}  feedbackCountsResponse
// @Router   /api/feedback/counts [get]
func (h *FeedbackHandler) Counts(c *fiber.Ctx) error {
	start := time.Now()
	f, err := feedbackFilter(c, false)
	if err != nil {
		return err
	}
	res, err := h.client.CountByStatus(c.Context(), f)
	logFeedback(c, start, "CountByStatus", 0, "", err)
	if err != nil {
		if isFeedbackUnavailable(err) {
			return c.JSON(feedbackCountsResponse{Error: unavailableMessage, Counts: map[string]int32{}})
		}
		return mapFeedbackError(err)
	}
	return c.JSON(feedbackCountsResponse{Available: true, Counts: res.Counts, Total: res.Total})
}

// Insights godoc
// @Summary  Read the inbox numbers for a range (default: the last 30 days)
// @Tags     feedback
// @Produce  json
// @Success  200  {object}  feedbackInsightsResponse
// @Router   /api/feedback/insights [get]
func (h *FeedbackHandler) Insights(c *fiber.Ctx) error {
	start := time.Now()
	from, err := queryTime(c, "from")
	if err != nil {
		return err
	}
	to, err := queryTime(c, "to")
	if err != nil {
		return err
	}
	res, err := h.client.GetInsights(c.Context(), ogenfeedback.InsightsQuery{
		From: from, To: to, GroupIDs: queryList(c, "group"), TierIDs: queryList(c, "tier"), Types: queryList(c, "type"),
	})
	logFeedback(c, start, "GetInsights", 0, "", err)
	if err != nil {
		if isFeedbackUnavailable(err) {
			return c.JSON(feedbackInsightsResponse{Error: unavailableMessage})
		}
		return mapFeedbackError(err)
	}
	return c.JSON(feedbackInsightsResponse{Available: true, Insights: &res})
}

// Get godoc
// @Summary  Read one item with its timeline, by id or by FB-<number>
// @Tags     feedback
// @Produce  json
// @Param    ref  path  string  true  "Item id or FB-<number>"
// @Success  200  {object}  ogenfeedback.Detail
// @Router   /api/feedback/{ref} [get]
func (h *FeedbackHandler) Get(c *fiber.Ctx) error {
	start := time.Now()
	id, number, ok := parseFeedbackRef(c.Params("ref"))
	if !ok {
		return fiber.NewError(fiber.StatusNotFound, "feedback not found")
	}
	out, err := h.client.Get(c.Context(), id, number)
	logFeedback(c, start, "GetFeedback", 0, "", err)
	if err != nil {
		return mapFeedbackError(err)
	}
	return c.JSON(out)
}

// AttachmentURL godoc
// @Summary  Mint a fresh signed URL for an attachment
// @Tags     feedback
// @Produce  json
// @Success  200  {object}  ogenfeedback.AttachmentURL
// @Router   /api/feedback/attachments/{id}/url [get]
func (h *FeedbackHandler) AttachmentURL(c *fiber.Ctx) error {
	start := time.Now()
	out, err := h.client.GetAttachmentURL(c.Context(), c.Params("id"))
	logFeedback(c, start, "GetAttachmentURL", 0, "", err)
	if err != nil {
		return mapFeedbackError(err)
	}
	return c.JSON(out)
}

// Settings godoc
// @Summary  Read the feedback settings
// @Tags     feedback
// @Produce  json
// @Success  200  {object}  ogenfeedback.Settings
// @Router   /api/feedback/settings [get]
func (h *FeedbackHandler) Settings(c *fiber.Ctx) error {
	start := time.Now()
	out, err := h.client.GetSettings(c.Context())
	logFeedback(c, start, "GetSettings", 0, "", err)
	if err != nil {
		return mapFeedbackError(err)
	}
	return c.JSON(out)
}

// UpdateSettings godoc
// @Summary  Replace the feedback settings (whole resource)
// @Tags     feedback
// @Accept   json
// @Produce  json
// @Success  200  {object}  ogenfeedback.Settings
// @Router   /api/feedback/settings [put]
func (h *FeedbackHandler) UpdateSettings(c *fiber.Ctx) error {
	start := time.Now()
	var s ogenfeedback.Settings
	if err := c.BodyParser(&s); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.UpdateSettings(c.Context(), s, actor)
	logFeedback(c, start, "UpdateSettings", 0, actor.Email, err)
	if err != nil {
		return mapFeedbackError(err)
	}
	return c.JSON(out)
}

// Config godoc
// @Summary  The outside origins the item page links into
// @Tags     feedback
// @Produce  json
// @Success  200  {object}  FeedbackLinks
// @Router   /api/feedback/config [get]
func (h *FeedbackHandler) Config(c *fiber.Ctx) error {
	return c.JSON(h.links)
}

type feedbackAdmin struct {
	Email string `json:"email"`
	Name  string `json:"name"`
}

// Admins godoc
// @Summary  List the Harbor admins who have signed in, for the assignee picker
// @Tags     feedback
// @Produce  json
// @Success  200  {array}  feedbackAdmin
// @Router   /api/feedback/admins [get]
func (h *FeedbackHandler) Admins(c *fiber.Ctx) error {
	users, err := h.admins.List(c.Context())
	if err != nil {
		return err
	}
	out := make([]feedbackAdmin, 0, len(users))
	for _, u := range users {
		out = append(out, feedbackAdmin{Email: u.Email, Name: u.Name})
	}
	return c.JSON(out)
}

type feedbackStatusRequest struct {
	IDs     []string `json:"ids"`
	Status  string   `json:"status"`
	Reason  string   `json:"reason"`
	Message string   `json:"message"`
	Notify  bool     `json:"notify"`
}

// SetStatus godoc
// @Summary  Move items to a status, optionally replying to their testers
// @Tags     feedback
// @Accept   json
// @Produce  json
// @Success  200  {object}  ogenfeedback.BulkResult
// @Router   /api/feedback/status [post]
func (h *FeedbackHandler) SetStatus(c *fiber.Ctx) error {
	start := time.Now()
	var req feedbackStatusRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	if err := checkFeedbackIDs(req.IDs); err != nil {
		return err
	}
	if err := checkMessageLength(req.Message); err != nil {
		return err
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.SetStatus(c.Context(), req.IDs, req.Status, req.Reason, req.Message, !req.Notify, actor)
	logFeedback(c, start, "SetStatus", len(req.IDs), actor.Email, err)
	if err != nil {
		return mapFeedbackError(err)
	}
	return c.JSON(out)
}

type feedbackDuplicateRequest struct {
	IDs        []string `json:"ids"`
	OriginalID string   `json:"originalId"`
	Notify     bool     `json:"notify"`
}

// MarkDuplicate godoc
// @Summary  Merge items into an original
// @Tags     feedback
// @Accept   json
// @Produce  json
// @Success  200  {object}  ogenfeedback.BulkResult
// @Router   /api/feedback/duplicate [post]
func (h *FeedbackHandler) MarkDuplicate(c *fiber.Ctx) error {
	start := time.Now()
	var req feedbackDuplicateRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	if err := checkFeedbackIDs(req.IDs); err != nil {
		return err
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.MarkDuplicate(c.Context(), req.IDs, req.OriginalID, !req.Notify, actor)
	logFeedback(c, start, "MarkDuplicate", len(req.IDs), actor.Email, err)
	if err != nil {
		return mapFeedbackError(err)
	}
	return c.JSON(out)
}

type feedbackAssignRequest struct {
	IDs           []string `json:"ids"`
	AssigneeEmail string   `json:"assigneeEmail"`
}

// Assign godoc
// @Summary  Set or clear the assignee of items
// @Tags     feedback
// @Accept   json
// @Produce  json
// @Success  200  {object}  ogenfeedback.BulkResult
// @Router   /api/feedback/assign [post]
func (h *FeedbackHandler) Assign(c *fiber.Ctx) error {
	start := time.Now()
	var req feedbackAssignRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	if err := checkFeedbackIDs(req.IDs); err != nil {
		return err
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.Assign(c.Context(), req.IDs, strings.TrimSpace(req.AssigneeEmail), actor)
	logFeedback(c, start, "Assign", len(req.IDs), actor.Email, err)
	if err != nil {
		return mapFeedbackError(err)
	}
	return c.JSON(out)
}

type feedbackTagsRequest struct {
	Tags []string `json:"tags"`
}

// SetTags godoc
// @Summary  Replace an item's tags
// @Tags     feedback
// @Accept   json
// @Produce  json
// @Success  200  {object}  ogenfeedback.Summary
// @Router   /api/feedback/{id}/tags [put]
func (h *FeedbackHandler) SetTags(c *fiber.Ctx) error {
	start := time.Now()
	var req feedbackTagsRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	if len(req.Tags) > maxFeedbackTags {
		return fiber.NewError(fiber.StatusUnprocessableEntity, "at most 10 tags")
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.SetTags(c.Context(), c.Params("id"), req.Tags, actor)
	logFeedback(c, start, "SetTags", 1, actor.Email, err)
	if err != nil {
		return mapFeedbackError(err)
	}
	return c.JSON(out)
}

type feedbackMessageRequest struct {
	Body       string `json:"body"`
	Internal   bool   `json:"internal"`
	NextStatus string `json:"nextStatus"`
	Reason     string `json:"reason"`
	Notify     bool   `json:"notify"`
}

// AddMessage godoc
// @Summary  Reply to the tester or add an internal note, optionally moving the item
// @Tags     feedback
// @Accept   json
// @Produce  json
// @Success  200  {object}  ogenfeedback.MessageResult
// @Router   /api/feedback/{id}/messages [post]
func (h *FeedbackHandler) AddMessage(c *fiber.Ctx) error {
	start := time.Now()
	var req feedbackMessageRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	if err := checkMessageLength(req.Body); err != nil {
		return err
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.AddMessage(c.Context(), ogenfeedback.MessageInput{
		FeedbackID: c.Params("id"), Body: req.Body, Internal: req.Internal,
		NextStatus: req.NextStatus, Reason: req.Reason, Silent: !req.Notify,
	}, actor)
	logFeedback(c, start, "AddMessage", 1, actor.Email, err)
	if err != nil {
		return mapFeedbackError(err)
	}
	return c.JSON(out)
}

type feedbackEditMessageRequest struct {
	Body string `json:"body"`
}

// EditMessage godoc
// @Summary  Edit your own reply or note within Ogen's edit window
// @Tags     feedback
// @Accept   json
// @Produce  json
// @Success  200  {object}  ogenfeedback.Message
// @Router   /api/feedback/messages/{id} [patch]
func (h *FeedbackHandler) EditMessage(c *fiber.Ctx) error {
	start := time.Now()
	var req feedbackEditMessageRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	if err := checkMessageLength(req.Body); err != nil {
		return err
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.EditMessage(c.Context(), c.Params("id"), req.Body, actor)
	logFeedback(c, start, "EditMessage", 1, actor.Email, err)
	if err != nil {
		return mapFeedbackError(err)
	}
	return c.JSON(out)
}

// actor is the signed-in admin. Without an email the write can't be
// attributed, so it is refused.
func (h *FeedbackHandler) actor(c *fiber.Ctx) (ogenfeedback.Actor, error) {
	op, err := h.operator(c)
	if err != nil {
		return ogenfeedback.Actor{}, err
	}
	if strings.TrimSpace(op.Email) == "" {
		return ogenfeedback.Actor{}, fiber.NewError(fiber.StatusUnauthorized, "authentication required")
	}
	return ogenfeedback.Actor{Kind: "admin", Email: op.Email, Name: op.Name}, nil
}

// feedbackFilter reads the inbox filter from the query. Repeatable params also
// accept comma-separated values. withStatus is false for counts, which ignore
// statuses.
func feedbackFilter(c *fiber.Ctx, withStatus bool) (ogenfeedback.Filter, error) {
	f := ogenfeedback.Filter{
		Types: queryList(c, "type"), Sources: queryList(c, "source"),
		TenantID: c.Query("tenant"), TierIDs: queryList(c, "tier"), GroupIDs: queryList(c, "group"),
		Assignee: c.Query("assignee"), IssueKey: c.Query("issueKey"),
		IssueStateTypes: queryList(c, "issueState"), Query: c.Query("q"), Tags: queryList(c, "tag"),
	}
	if withStatus {
		f.Statuses = queryList(c, "status")
	}
	var err error
	if f.HasIssue, err = queryBool(c, "hasIssue"); err != nil {
		return f, err
	}
	if f.HasAttachments, err = queryBool(c, "hasAttachments"); err != nil {
		return f, err
	}
	if f.RatingMin, err = queryRating(c, "ratingMin"); err != nil {
		return f, err
	}
	if f.RatingMax, err = queryRating(c, "ratingMax"); err != nil {
		return f, err
	}
	if f.From, err = queryTime(c, "from"); err != nil {
		return f, err
	}
	f.To, err = queryTime(c, "to")
	return f, err
}

// queryList reads a repeatable query param, splitting comma-separated values.
func queryList(c *fiber.Ctx, key string) []string {
	var out []string
	for _, raw := range c.Context().QueryArgs().PeekMulti(key) {
		for v := range strings.SplitSeq(string(raw), ",") {
			if v = strings.TrimSpace(v); v != "" {
				out = append(out, v)
			}
		}
	}
	return out
}

func queryBool(c *fiber.Ctx, key string) (*bool, error) {
	raw := c.Query(key)
	if raw == "" {
		return nil, nil
	}
	v, err := strconv.ParseBool(raw)
	if err != nil {
		return nil, fiber.NewError(fiber.StatusUnprocessableEntity, key+" must be true or false")
	}
	return &v, nil
}

func queryRating(c *fiber.Ctx, key string) (int32, error) {
	raw := c.Query(key)
	if raw == "" {
		return 0, nil
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v < 1 || v > 5 {
		return 0, fiber.NewError(fiber.StatusUnprocessableEntity, key+" must be 1 to 5")
	}
	return int32(v), nil
}

// queryTime reads an RFC 3339 time.
func queryTime(c *fiber.Ctx, key string) (*time.Time, error) {
	raw := c.Query(key)
	if raw == "" {
		return nil, nil
	}
	t, err := time.Parse(time.RFC3339, raw)
	if err != nil {
		return nil, fiber.NewError(fiber.StatusUnprocessableEntity, key+" must be an RFC 3339 time")
	}
	return &t, nil
}

// parseFeedbackRef reads an item reference: FB-<number> (any case) or an id.
func parseFeedbackRef(ref string) (id string, number int64, ok bool) {
	ref = strings.TrimSpace(ref)
	if len(ref) > 3 && strings.EqualFold(ref[:3], "FB-") {
		n, err := strconv.ParseInt(ref[3:], 10, 64)
		if err != nil || n < 1 {
			return "", 0, false
		}
		return "", n, true
	}
	return ref, 0, ref != ""
}

func checkFeedbackIDs(ids []string) error {
	switch {
	case len(ids) == 0:
		return fiber.NewError(fiber.StatusUnprocessableEntity, "ids are required")
	case len(ids) > maxFeedbackIDs:
		return fiber.NewError(fiber.StatusUnprocessableEntity, "at most 100 ids")
	}
	return nil
}

func checkMessageLength(body string) error {
	if utf8.RuneCountInString(body) > maxFeedbackMessage {
		return fiber.NewError(fiber.StatusUnprocessableEntity, "message must be at most 10,000 characters")
	}
	return nil
}

const unavailableMessage = "Ogen's feedback service is unreachable"

// isFeedbackUnavailable reports whether err means Ogen can't be reached right
// now: the client is unconfigured, the call failed with Unavailable or a
// deadline, or the Ogen it reached doesn't serve FeedbackAdminService yet.
func isFeedbackUnavailable(err error) bool {
	switch status.Code(err) {
	case codes.Unavailable, codes.DeadlineExceeded, codes.Unimplemented:
		return true
	}
	return errors.Is(err, ogenfeedback.ErrUnavailable)
}

// mapFeedbackError translates client and gRPC errors to HTTP. Ogen's message
// is passed through for the codes the UI shows inline.
func mapFeedbackError(err error) error {
	if isFeedbackUnavailable(err) {
		return fiber.NewError(fiber.StatusServiceUnavailable, "ogen_unavailable")
	}
	st, ok := status.FromError(err)
	if !ok {
		return err
	}
	switch st.Code() {
	case codes.InvalidArgument:
		return fiber.NewError(fiber.StatusUnprocessableEntity, st.Message())
	case codes.NotFound:
		return fiber.NewError(fiber.StatusNotFound, "feedback not found")
	case codes.FailedPrecondition:
		return fiber.NewError(fiber.StatusConflict, st.Message())
	default:
		return fiber.NewError(fiber.StatusBadGateway, "feedback request failed")
	}
}

// logFeedback emits one line per call: the RPC, how many items a write named,
// the actor, and the outcome.
func logFeedback(c *fiber.Ctx, start time.Time, rpc string, ids int, actor string, err error) {
	attrs := []any{logging.AttrComponent, "feedback", "rpc", rpc, "duration_ms", time.Since(start).Milliseconds(), "code", status.Code(err).String()}
	if actor != "" {
		attrs = append(attrs, "ids", ids, "actor", actor)
	}
	slog.InfoContext(c.Context(), "feedback request", attrs...)
}
