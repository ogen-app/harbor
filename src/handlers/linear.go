package handlers

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"

	"github.com/ogen-app/harbor/src/integration/linear"
	"github.com/ogen-app/harbor/src/linearsync"
	"github.com/ogen-app/harbor/src/logging"
	"github.com/ogen-app/harbor/src/repository/harbor"
)

// LinearHandler is the REST surface of the Linear integration: create issues
// from feedback, link and unlink, the Linear issues tab, the item's Linear
// card, the pickers and the Linear settings. While Linear isn't connected,
// reads say so with connected:false and writes return 409.
type LinearHandler struct {
	svc      *linearsync.Service
	operator OperatorIdentity
}

func NewLinearHandler(svc *linearsync.Service, operator OperatorIdentity) *LinearHandler {
	return &LinearHandler{svc: svc, operator: operator}
}

// Register mounts the Linear routes behind auth.
func (h *LinearHandler) Register(app *fiber.App, requireAuth fiber.Handler) {
	app.Get("/api/linear/status", requireAuth, h.Status)
	app.Post("/api/linear/connect", requireAuth, h.Connect)
	app.Post("/api/linear/disconnect", requireAuth, h.Disconnect)
	app.Get("/api/linear/teams", requireAuth, h.Teams)
	app.Get("/api/linear/projects", requireAuth, h.Projects)
	app.Get("/api/linear/labels", requireAuth, h.Labels)
	app.Get("/api/linear/users", requireAuth, h.Users)
	app.Get("/api/linear/cycles", requireAuth, h.Cycles)
	app.Get("/api/linear/search", requireAuth, h.Search)
	app.Post("/api/linear/draft", requireAuth, h.Draft)
	app.Post("/api/linear/issues", requireAuth, h.Create)
	app.Get("/api/linear/issues", requireAuth, h.Issues)
	app.Post("/api/linear/links", requireAuth, h.Link)
	app.Delete("/api/linear/links", requireAuth, h.Unlink)
	app.Get("/api/linear/feedback/:feedbackId", requireAuth, h.Card)
	app.Get("/api/linear/settings", requireAuth, h.Settings)
	app.Put("/api/linear/settings", requireAuth, h.SaveSettings)
}

func (h *LinearHandler) admin(c *fiber.Ctx) (linearsync.Admin, error) {
	op, err := h.operator(c)
	if err != nil {
		return linearsync.Admin{}, err
	}
	if strings.TrimSpace(op.Email) == "" {
		return linearsync.Admin{}, fiber.NewError(fiber.StatusUnauthorized, "authentication required")
	}
	return linearsync.Admin{Email: op.Email, Name: op.Name, Picture: op.Picture}, nil
}

// Status godoc
// @Summary  The Linear connection: workspace, webhook and reconcile health
// @Tags     linear
// @Produce  json
// @Success  200  {object}  linearsync.Status
// @Router   /api/linear/status [get]
func (h *LinearHandler) Status(c *fiber.Ctx) error {
	st, err := h.svc.Status(c.Context())
	if err != nil {
		return mapLinearError(c, err)
	}
	return c.JSON(st)
}

// Connect godoc
// @Summary  Connect Linear again after a disconnect or a revocation
// @Tags     linear
// @Produce  json
// @Success  200  {object}  linearsync.Status
// @Router   /api/linear/connect [post]
func (h *LinearHandler) Connect(c *fiber.Ctx) error {
	a, err := h.admin(c)
	if err != nil {
		return err
	}
	st, err := h.svc.Connect(c.Context())
	logLinear(c, "connect", a.Email, err)
	if err != nil {
		return mapLinearError(c, err)
	}
	return c.JSON(st)
}

// Disconnect godoc
// @Summary  Stop using Linear until it's connected again
// @Tags     linear
// @Success  204
// @Router   /api/linear/disconnect [post]
func (h *LinearHandler) Disconnect(c *fiber.Ctx) error {
	a, err := h.admin(c)
	if err != nil {
		return err
	}
	err = h.svc.Disconnect(c.Context())
	logLinear(c, "disconnect", a.Email, err)
	if err != nil {
		return mapLinearError(c, err)
	}
	return c.SendStatus(fiber.StatusNoContent)
}

// pickerResponse wraps a picker list; connected is false while Linear isn't.
type pickerResponse[T any] struct {
	Connected bool `json:"connected"`
	Items     []T  `json:"items"`
}

func picker[T any](c *fiber.Ctx, items []T, err error) error {
	if errors.Is(err, linearsync.ErrNotConnected) {
		return c.JSON(pickerResponse[T]{Items: []T{}})
	}
	if err != nil {
		return mapLinearError(c, err)
	}
	return c.JSON(pickerResponse[T]{Connected: true, Items: items})
}

func (h *LinearHandler) Teams(c *fiber.Ctx) error {
	v, err := h.svc.Teams(c.Context())
	return picker(c, v, err)
}

func (h *LinearHandler) Projects(c *fiber.Ctx) error {
	if c.Query("team") == "" {
		return fiber.NewError(fiber.StatusUnprocessableEntity, "team is required")
	}
	v, err := h.svc.Projects(c.Context(), c.Query("team"))
	return picker(c, v, err)
}

func (h *LinearHandler) Labels(c *fiber.Ctx) error {
	if c.Query("team") == "" {
		return fiber.NewError(fiber.StatusUnprocessableEntity, "team is required")
	}
	v, err := h.svc.Labels(c.Context(), c.Query("team"))
	return picker(c, v, err)
}

func (h *LinearHandler) Users(c *fiber.Ctx) error {
	v, err := h.svc.Users(c.Context())
	return picker(c, v, err)
}

func (h *LinearHandler) Cycles(c *fiber.Ctx) error {
	if c.Query("team") == "" {
		return fiber.NewError(fiber.StatusUnprocessableEntity, "team is required")
	}
	v, err := h.svc.Cycles(c.Context(), c.Query("team"))
	return picker(c, v, err)
}

// Search godoc
// @Summary  Search Linear issues to link feedback to
// @Tags     linear
// @Produce  json
// @Param    q      query  string  true   "Text"
// @Param    scope  query  string  false  "open | feedback | all"
// @Router   /api/linear/search [get]
func (h *LinearHandler) Search(c *fiber.Ctx) error {
	q := strings.TrimSpace(c.Query("q"))
	if q == "" {
		return c.JSON(pickerResponse[linearsync.SearchResult]{Connected: true, Items: []linearsync.SearchResult{}})
	}
	v, err := h.svc.Search(c.Context(), q, c.Query("scope"))
	return picker(c, v, err)
}

type feedbackIDsRequest struct {
	FeedbackIDs []string `json:"feedbackIds"`
}

// Draft godoc
// @Summary  The issue the create drawer opens with, built from the items
// @Tags     linear
// @Accept   json
// @Produce  json
// @Success  200  {object}  linearsync.Draft
// @Router   /api/linear/draft [post]
func (h *LinearHandler) Draft(c *fiber.Ctx) error {
	var req feedbackIDsRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	d, err := h.svc.Draft(c.Context(), req.FeedbackIDs)
	if err != nil {
		return mapLinearError(c, err)
	}
	return c.JSON(d)
}

// Create godoc
// @Summary  Create a Linear issue from feedback and link the items to it
// @Tags     linear
// @Accept   json
// @Produce  json
// @Success  201  {object}  harbor.LinearIssue
// @Router   /api/linear/issues [post]
func (h *LinearHandler) Create(c *fiber.Ctx) error {
	var in linearsync.CreateInput
	if err := c.BodyParser(&in); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	a, err := h.admin(c)
	if err != nil {
		return err
	}
	issue, err := h.svc.Create(c.Context(), in, a)
	logLinear(c, "create", a.Email, err, "items", len(in.FeedbackIDs), "issue", issue.Identifier)
	if err != nil {
		return mapLinearError(c, err)
	}
	return c.Status(fiber.StatusCreated).JSON(issue)
}

type linkRequest struct {
	FeedbackIDs []string `json:"feedbackIds"`
	Issue       string   `json:"issue"` // an issue id, key or URL
}

// Link godoc
// @Summary  Link feedback to an existing Linear issue (id, key or URL)
// @Tags     linear
// @Accept   json
// @Produce  json
// @Success  200  {object}  harbor.LinearIssue
// @Router   /api/linear/links [post]
func (h *LinearHandler) Link(c *fiber.Ctx) error {
	var req linkRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	a, err := h.admin(c)
	if err != nil {
		return err
	}
	issue, err := h.svc.Link(c.Context(), req.FeedbackIDs, req.Issue, a)
	logLinear(c, "link", a.Email, err, "items", len(req.FeedbackIDs), "issue", issue.Identifier)
	if err != nil {
		return mapLinearError(c, err)
	}
	return c.JSON(issue)
}

type unlinkRequest struct {
	FeedbackIDs []string `json:"feedbackIds"`
	IssueID     string   `json:"issueId"`
}

// Unlink godoc
// @Summary  Unlink feedback from a Linear issue
// @Tags     linear
// @Accept   json
// @Success  204
// @Router   /api/linear/links [delete]
func (h *LinearHandler) Unlink(c *fiber.Ctx) error {
	var req unlinkRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	a, err := h.admin(c)
	if err != nil {
		return err
	}
	err = h.svc.Unlink(c.Context(), req.FeedbackIDs, req.IssueID, a)
	logLinear(c, "unlink", a.Email, err, "items", len(req.FeedbackIDs))
	if err != nil {
		return mapLinearError(c, err)
	}
	return c.SendStatus(fiber.StatusNoContent)
}

type issuesResponse struct {
	Available bool                  `json:"available"`
	Error     string                `json:"error,omitempty"`
	Items     []linearsync.IssueRow `json:"items"`
}

// Issues godoc
// @Summary  The Linear issues tab: linked issues with feedback counts and decisions
// @Tags     linear
// @Produce  json
// @Param    project  query  string  false  "Project id"
// @Param    state    query  string  false  "not_done | done_open"
// @Router   /api/linear/issues [get]
func (h *LinearHandler) Issues(c *fiber.Ctx) error {
	rows, err := h.svc.Issues(c.Context(), linearsync.IssueFilter{ProjectID: c.Query("project"), State: c.Query("state")})
	if err != nil {
		if isFeedbackUnavailable(err) {
			return c.JSON(issuesResponse{Error: unavailableMessage, Items: []linearsync.IssueRow{}})
		}
		return mapLinearError(c, err)
	}
	return c.JSON(issuesResponse{Available: true, Items: rows})
}

// Card godoc
// @Summary  The Linear card on an item: its issues, history, counts and decisions
// @Tags     linear
// @Produce  json
// @Success  200  {object}  linearsync.Card
// @Router   /api/linear/feedback/{feedbackId} [get]
func (h *LinearHandler) Card(c *fiber.Ctx) error {
	card, err := h.svc.Card(c.Context(), c.Params("feedbackId"))
	if err != nil {
		if !isFeedbackUnavailable(err) {
			return mapLinearError(c, err)
		}
		// Ogen is unreachable: still say how Linear is doing.
		st, stErr := h.svc.Status(c.Context())
		if stErr != nil {
			return mapLinearError(c, stErr)
		}
		return c.JSON(linearsync.Card{Status: st, Links: []linearsync.CardLink{}, Error: unavailableMessage})
	}
	return c.JSON(card)
}

// Settings godoc
// @Summary  Where new issues go and how linked issues move feedback
// @Tags     linear
// @Produce  json
// @Success  200  {object}  harbor.LinearSettings
// @Router   /api/linear/settings [get]
func (h *LinearHandler) Settings(c *fiber.Ctx) error {
	st, err := h.svc.Settings(c.Context())
	if err != nil {
		return mapLinearError(c, err)
	}
	return c.JSON(st)
}

type linearSettingsRequest struct {
	Defaults map[string]harbor.LinearDefaults `json:"defaults"`
	Mapping  harbor.LinearMapping             `json:"mapping"`
}

// SaveSettings godoc
// @Summary  Replace the Linear defaults and mapping
// @Tags     linear
// @Accept   json
// @Produce  json
// @Success  200  {object}  harbor.LinearSettings
// @Router   /api/linear/settings [put]
func (h *LinearHandler) SaveSettings(c *fiber.Ctx) error {
	var req linearSettingsRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	a, err := h.admin(c)
	if err != nil {
		return err
	}
	st, err := h.svc.SaveSettings(c.Context(), req.Defaults, req.Mapping, a)
	logLinear(c, "save_settings", a.Email, err)
	if err != nil {
		return mapLinearError(c, err)
	}
	return c.JSON(st)
}

// mapLinearError turns the service's errors into HTTP: not connected is 409,
// a refused request 422, Linear's own errors 502 with its message, a lasting
// rate limit 503 with Retry-After, and Ogen's errors as the feedback routes
// map them.
func mapLinearError(c *fiber.Ctx, err error) error {
	var ve *linearsync.ValidationError
	var le *linear.Error
	var rl *linear.RateLimitedError
	switch {
	case errors.Is(err, linearsync.ErrNotConnected), errors.Is(err, linear.ErrNotConfigured):
		return fiber.NewError(fiber.StatusConflict, "linear_not_connected")
	case errors.As(err, &ve):
		return fiber.NewError(fiber.StatusUnprocessableEntity, ve.Message)
	case errors.Is(err, linear.ErrIssueNotFound):
		return fiber.NewError(fiber.StatusNotFound, "There’s no such issue in Linear.")
	case errors.As(err, &le):
		return fiber.NewError(fiber.StatusBadGateway, "Linear: "+le.Message)
	case errors.As(err, &rl):
		c.Set(fiber.HeaderRetryAfter, strconv.Itoa(int(rl.RetryAfter/time.Second)))
		return fiber.NewError(fiber.StatusServiceUnavailable, "Linear is rate limiting Harbor; try again shortly.")
	case errors.Is(err, context.DeadlineExceeded):
		return fiber.NewError(fiber.StatusServiceUnavailable, "Linear didn’t answer in time.")
	}
	// Ogen's errors map as on the feedback routes; anything else passes through.
	return mapFeedbackError(err)
}

func logLinear(c *fiber.Ctx, op, actor string, err error, attrs ...any) {
	all := append([]any{logging.AttrComponent, "linear", "op", op, "actor", actor, "ok", err == nil}, attrs...)
	if err != nil {
		all = append(all, logging.AttrError, err)
	}
	slog.InfoContext(c.Context(), "linear request", all...)
}
