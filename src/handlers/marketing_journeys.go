package handlers

import (
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"

	"github.com/ogen-app/harbor/src/repository/ogenmarketing"
)

// Shape limits Harbor checks before calling Ogen; Ogen owns the rules.
const maxJourneySteps = 50

// journeyStates are the values the people filter takes.
var journeyStates = map[string]bool{"": true, "waiting": true, "sent": true, "skipped": true, "left": true, "failed": true}

// MarketingJourneysHandler is the REST surface of the Journeys page: the
// journeys, their versions, status and the people in them. A thin adapter
// over Ogen's MarketingAdminService that adds the signed-in operator as
// actor_email on every write.
type MarketingJourneysHandler struct {
	client   *ogenmarketing.Client
	operator OperatorLookup
}

func NewMarketingJourneysHandler(client *ogenmarketing.Client, operator OperatorLookup) *MarketingJourneysHandler {
	return &MarketingJourneysHandler{client: client, operator: operator}
}

// Register mounts the journey routes behind auth.
func (h *MarketingJourneysHandler) Register(app *fiber.App, requireAuth fiber.Handler) {
	app.Get("/api/marketing/journeys", requireAuth, h.ListJourneys)
	app.Post("/api/marketing/journeys", requireAuth, h.CreateJourney)
	app.Get("/api/marketing/journeys/:id", requireAuth, h.GetJourney)
	app.Get("/api/marketing/journeys/:id/versions", requireAuth, h.ListVersions)
	app.Post("/api/marketing/journeys/:id/versions", requireAuth, h.SaveVersion)
	app.Post("/api/marketing/journeys/:id/status", requireAuth, h.SetStatus)
	app.Get("/api/marketing/journeys/:id/people", requireAuth, h.ListPeople)
}

// journeyResponse carries the journey and its per-step numbers beside
// available; they are absent while Ogen is unreachable.
type journeyResponse struct {
	Available bool   `json:"available"`
	Error     string `json:"error,omitempty"`
	*ogenmarketing.JourneyDetail
}

// ListJourneys godoc
// @Summary  The journeys, newest first, each with its totals
// @Tags     marketing
// @Produce  json
// @Param    archived  query  bool  false  "Include archived journeys"
// @Success  200  {object}  marketingPage[ogenmarketing.Journey]
// @Router   /api/marketing/journeys [get]
func (h *MarketingJourneysHandler) ListJourneys(c *fiber.Ctx) error {
	start := time.Now()
	out, err := h.client.ListJourneys(c.Context(), c.QueryBool("archived"))
	logMarketing(c, start, "ListJourneys", "", err)
	return listOrUnavailable(c, out, "", err)
}

// GetJourney godoc
// @Summary  A journey's current version with a count per step
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  journeyResponse
// @Router   /api/marketing/journeys/{id} [get]
func (h *MarketingJourneysHandler) GetJourney(c *fiber.Ctx) error {
	start := time.Now()
	out, err := h.client.GetJourney(c.Context(), c.Params("id"))
	logMarketing(c, start, "GetJourney", "", err)
	return recordOrUnavailable(c, out, err, func(r *ogenmarketing.JourneyDetail, msg string) journeyResponse {
		return journeyResponse{Available: r != nil, Error: msg, JourneyDetail: r}
	})
}

// CreateJourney godoc
// @Summary  Make a draft journey with no versions
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Param    body  body  ogenmarketing.JourneyInput  true  "Key, name, description and trigger"
// @Success  201  {object}  ogenmarketing.Journey
// @Failure  409  "The key is taken"
// @Router   /api/marketing/journeys [post]
func (h *MarketingJourneysHandler) CreateJourney(c *fiber.Ctx) error {
	start := time.Now()
	var in ogenmarketing.JourneyInput
	if err := c.BodyParser(&in); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	in.Key, in.Name = strings.TrimSpace(in.Key), strings.TrimSpace(in.Name)
	switch {
	case in.Key == "":
		return fiber.NewError(fiber.StatusUnprocessableEntity, "a key is required")
	case in.Name == "":
		return fiber.NewError(fiber.StatusUnprocessableEntity, "a name is required")
	}
	actor, err := marketingActor(c, h.operator)
	if err != nil {
		return err
	}
	out, err := h.client.CreateJourney(c.Context(), in, actor)
	logMarketing(c, start, "CreateJourney", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.Status(fiber.StatusCreated).JSON(out)
}

// SaveVersion godoc
// @Summary  Save steps as the journey's next version
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Param    body  body  ogenmarketing.JourneyVersionInput  true  "The steps; baseVersion is the version the edit started from"
// @Success  200  {object}  ogenmarketing.Journey
// @Failure  400  "A step is invalid; the message names it"
// @Failure  409  "The journey changed since the edit started, or is archived"
// @Router   /api/marketing/journeys/{id}/versions [post]
func (h *MarketingJourneysHandler) SaveVersion(c *fiber.Ctx) error {
	start := time.Now()
	var in ogenmarketing.JourneyVersionInput
	if err := c.BodyParser(&in); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	switch {
	case len(in.Steps) == 0:
		return fiber.NewError(fiber.StatusUnprocessableEntity, "a version needs at least one step")
	case len(in.Steps) > maxJourneySteps:
		return fiber.NewError(fiber.StatusUnprocessableEntity, "at most 50 steps")
	}
	actor, err := marketingActor(c, h.operator)
	if err != nil {
		return err
	}
	out, err := h.client.SaveJourneyVersion(c.Context(), c.Params("id"), in, actor)
	logMarketing(c, start, "SaveJourneyVersion", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

type journeyStatusRequest struct {
	// live, paused or archived.
	Status string `json:"status"`
}

// SetStatus godoc
// @Summary  Make a journey live, pause it or archive it
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Param    body  body  journeyStatusRequest  true  "live, paused or archived"
// @Success  200  {object}  ogenmarketing.Journey
// @Failure  409  "The change isn't allowed from the journey's status"
// @Router   /api/marketing/journeys/{id}/status [post]
func (h *MarketingJourneysHandler) SetStatus(c *fiber.Ctx) error {
	start := time.Now()
	var req journeyStatusRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	switch req.Status {
	case "live", "paused", "archived":
	default:
		return fiber.NewError(fiber.StatusUnprocessableEntity, "status must be live, paused or archived")
	}
	actor, err := marketingActor(c, h.operator)
	if err != nil {
		return err
	}
	out, err := h.client.SetJourneyStatus(c.Context(), c.Params("id"), req.Status, actor)
	logMarketing(c, start, "SetJourneyStatus", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

// ListVersions godoc
// @Summary  A journey's versions, newest first
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  marketingPage[ogenmarketing.JourneyVersion]
// @Router   /api/marketing/journeys/{id}/versions [get]
func (h *MarketingJourneysHandler) ListVersions(c *fiber.Ctx) error {
	start := time.Now()
	out, err := h.client.ListJourneyVersions(c.Context(), c.Params("id"))
	logMarketing(c, start, "ListJourneyVersions", "", err)
	return listOrUnavailable(c, out, "", err)
}

// ListPeople godoc
// @Summary  People in a journey at their latest step, latest first
// @Tags     marketing
// @Produce  json
// @Param    state      query  string  false  "waiting, sent, skipped, left or failed"
// @Param    pageSize   query  int     false  "Page size (server-clamped)"
// @Param    pageToken  query  string  false  "Keyset cursor from a prior response"
// @Success  200  {object}  marketingPage[ogenmarketing.JourneyPerson]
// @Router   /api/marketing/journeys/{id}/people [get]
func (h *MarketingJourneysHandler) ListPeople(c *fiber.Ctx) error {
	start := time.Now()
	state := c.Query("state")
	if !journeyStates[state] {
		return fiber.NewError(fiber.StatusUnprocessableEntity, "state must be waiting, sent, skipped, left or failed")
	}
	page, err := h.client.ListJourneyPeople(c.Context(), c.Params("id"), state, int32(c.QueryInt("pageSize", 0)), c.Query("pageToken"))
	logMarketing(c, start, "ListJourneyPeople", "", err)
	return listOrUnavailable(c, page.Items, page.NextPageToken, err)
}
