package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"

	"github.com/ogen-app/harbor/src/repository/ogenemail"
	"github.com/ogen-app/harbor/src/repository/ogenmarketing"
)

// MarketingBroadcastsHandler is the REST surface of the Broadcasts and Sent
// log pages: broadcasts and their preview, review, scheduling and report, the
// image library, saved blocks, releases, and every marketing email sent. A
// thin adapter over Ogen's MarketingAdminService that adds the signed-in
// operator as actor_email on every write.
type MarketingBroadcastsHandler struct {
	client   *ogenmarketing.Client
	operator OperatorLookup
}

func NewMarketingBroadcastsHandler(client *ogenmarketing.Client, operator OperatorLookup) *MarketingBroadcastsHandler {
	return &MarketingBroadcastsHandler{client: client, operator: operator}
}

// Register mounts the broadcast routes behind auth. The fixed paths come
// before the :id routes that would otherwise claim them.
func (h *MarketingBroadcastsHandler) Register(app *fiber.App, requireAuth fiber.Handler) {
	app.Get("/api/marketing/broadcasts", requireAuth, h.ListBroadcasts)
	app.Post("/api/marketing/broadcasts", requireAuth, h.CreateBroadcast)
	app.Post("/api/marketing/broadcasts/preview", requireAuth, h.PreviewBroadcast)
	app.Post("/api/marketing/broadcasts/from-release", requireAuth, h.CreateFromRelease)
	app.Get("/api/marketing/broadcasts/:id", requireAuth, h.GetBroadcast)
	app.Put("/api/marketing/broadcasts/:id", requireAuth, h.UpdateBroadcast)
	app.Delete("/api/marketing/broadcasts/:id", requireAuth, h.DeleteBroadcast)
	app.Get("/api/marketing/broadcasts/:id/review", requireAuth, h.ReviewBroadcast)
	app.Post("/api/marketing/broadcasts/:id/test", requireAuth, h.SendTest)
	app.Post("/api/marketing/broadcasts/:id/schedule", requireAuth, h.ScheduleBroadcast)
	app.Post("/api/marketing/broadcasts/:id/cancel", requireAuth, h.CancelBroadcast)
	app.Post("/api/marketing/broadcasts/:id/stop", requireAuth, h.StopBroadcast)
	app.Get("/api/marketing/broadcasts/:id/report", requireAuth, h.GetReport)
	app.Get("/api/marketing/broadcasts/:id/recipients", requireAuth, h.ListRecipients)

	app.Get("/api/marketing/releases", requireAuth, h.ListReleases)

	app.Get("/api/marketing/images", requireAuth, h.ListImages)
	app.Post("/api/marketing/images", requireAuth, h.UploadImage)

	app.Get("/api/marketing/saved-blocks", requireAuth, h.ListSavedBlocks)
	app.Post("/api/marketing/saved-blocks", requireAuth, h.CreateSavedBlock)
	app.Put("/api/marketing/saved-blocks/:id", requireAuth, h.UpdateSavedBlock)
	app.Delete("/api/marketing/saved-blocks/:id", requireAuth, h.DeleteSavedBlock)

	app.Get("/api/marketing/sent", requireAuth, h.ListSent)
	app.Get("/api/marketing/sent/:id", requireAuth, h.GetSent)
}

// marketingPage is a list answer: the items, the cursor for the next page,
// and whether Ogen could be asked at all.
type marketingPage[T any] struct {
	Available     bool   `json:"available"`
	Error         string `json:"error,omitempty"`
	Items         []T    `json:"items"`
	NextPageToken string `json:"nextPageToken"`
}

// broadcastResponse, reviewResponse, reportResponse and sentEmailResponse
// carry the record's fields at the top level beside available; they are
// absent while Ogen is unreachable.
type broadcastResponse struct {
	Available bool   `json:"available"`
	Error     string `json:"error,omitempty"`
	*ogenmarketing.Broadcast
}

type reportResponse struct {
	Available bool   `json:"available"`
	Error     string `json:"error,omitempty"`
	*ogenmarketing.BroadcastReport
}

type reviewResponse struct {
	Available bool   `json:"available"`
	Error     string `json:"error,omitempty"`
	*ogenmarketing.BroadcastReview
}

type sentEmailResponse struct {
	Available bool   `json:"available"`
	Error     string `json:"error,omitempty"`
	*ogenemail.EmailDetail
}

// listOrUnavailable answers a list read: the soft unavailable state while
// Ogen can't be reached, the mapped error otherwise.
func listOrUnavailable[T any](c *fiber.Ctx, items []T, next string, err error) error {
	if err != nil {
		if isMarketingUnavailable(err) {
			return c.JSON(marketingPage[T]{Error: marketingUnavailableMessage, Items: []T{}})
		}
		return mapMarketingError(err)
	}
	return c.JSON(marketingPage[T]{Available: true, Items: items, NextPageToken: next})
}

// recordOrUnavailable answers a detail read: wrap builds the answer from the
// record, or from nil with the reason while Ogen can't be reached.
func recordOrUnavailable[T, R any](c *fiber.Ctx, rec T, err error, wrap func(rec *T, msg string) R) error {
	if err != nil {
		if isMarketingUnavailable(err) {
			return c.JSON(wrap(nil, marketingUnavailableMessage))
		}
		return mapMarketingError(err)
	}
	return c.JSON(wrap(&rec, ""))
}

// ListBroadcasts godoc
// @Summary  Page the broadcasts, newest first, with their send totals
// @Tags     marketing
// @Produce  json
// @Param    status     query  string  false  "Comma-separated statuses: draft, scheduled, sending, sent, stopped"
// @Param    q          query  string  false  "Name or subject substring"
// @Param    pageSize   query  int     false  "Page size (server-clamped)"
// @Param    pageToken  query  string  false  "Keyset cursor from a prior response"
// @Success  200  {object}  marketingPage[ogenmarketing.Broadcast]
// @Router   /api/marketing/broadcasts [get]
func (h *MarketingBroadcastsHandler) ListBroadcasts(c *fiber.Ctx) error {
	start := time.Now()
	page, err := h.client.ListBroadcasts(c.Context(), splitList(c.Query("status")), strings.TrimSpace(c.Query("q")),
		int32(c.QueryInt("pageSize", 0)), c.Query("pageToken"))
	logMarketing(c, start, "ListBroadcasts", "", err)
	return listOrUnavailable(c, page.Items, page.NextPageToken, err)
}

// GetBroadcast godoc
// @Summary  Read one broadcast with its content
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  broadcastResponse
// @Router   /api/marketing/broadcasts/{id} [get]
func (h *MarketingBroadcastsHandler) GetBroadcast(c *fiber.Ctx) error {
	start := time.Now()
	b, err := h.client.GetBroadcast(c.Context(), c.Params("id"))
	logMarketing(c, start, "GetBroadcast", "", err)
	return recordOrUnavailable(c, b, err, func(r *ogenmarketing.Broadcast, msg string) broadcastResponse {
		return broadcastResponse{Available: r != nil, Error: msg, Broadcast: r}
	})
}

// CreateBroadcast godoc
// @Summary  Start a draft broadcast
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Param    body  body  ogenmarketing.BroadcastInput  true  "The draft's fields; content is a JSON array of blocks"
// @Success  201  {object}  ogenmarketing.Broadcast
// @Router   /api/marketing/broadcasts [post]
func (h *MarketingBroadcastsHandler) CreateBroadcast(c *fiber.Ctx) error {
	start := time.Now()
	in, err := parseBroadcastBody(c)
	if err != nil {
		return err
	}
	actor, err := marketingActor(c, h.operator)
	if err != nil {
		return err
	}
	out, err := h.client.CreateBroadcast(c.Context(), in, actor)
	logMarketing(c, start, "CreateBroadcast", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.Status(fiber.StatusCreated).JSON(out)
}

// UpdateBroadcast godoc
// @Summary  Replace a draft's fields (autosave)
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Param    body  body  ogenmarketing.BroadcastInput  true  "Every editable field"
// @Success  200  {object}  ogenmarketing.Broadcast
// @Failure  409  "Not a draft: cancel a scheduled broadcast to edit it"
// @Router   /api/marketing/broadcasts/{id} [put]
func (h *MarketingBroadcastsHandler) UpdateBroadcast(c *fiber.Ctx) error {
	start := time.Now()
	in, err := parseBroadcastBody(c)
	if err != nil {
		return err
	}
	actor, err := marketingActor(c, h.operator)
	if err != nil {
		return err
	}
	out, err := h.client.UpdateBroadcast(c.Context(), c.Params("id"), in, actor)
	logMarketing(c, start, "UpdateBroadcast", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

// DeleteBroadcast godoc
// @Summary  Delete a draft
// @Tags     marketing
// @Success  204
// @Router   /api/marketing/broadcasts/{id} [delete]
func (h *MarketingBroadcastsHandler) DeleteBroadcast(c *fiber.Ctx) error {
	start := time.Now()
	actor, err := marketingActor(c, h.operator)
	if err != nil {
		return err
	}
	err = h.client.DeleteBroadcast(c.Context(), c.Params("id"), actor)
	logMarketing(c, start, "DeleteBroadcast", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.SendStatus(fiber.StatusNoContent)
}

// PreviewBroadcast godoc
// @Summary  Render a broadcast, with unsaved edits, as one contact gets it
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Param    body  body  ogenmarketing.PreviewInput  true  "The saved broadcast id and any unsaved fields; a missing field keeps the saved value"
// @Success  200  {object}  ogenmarketing.RenderedEmail
// @Failure  400  "The document is invalid; the message names the block"
// @Router   /api/marketing/broadcasts/preview [post]
func (h *MarketingBroadcastsHandler) PreviewBroadcast(c *fiber.Ctx) error {
	start := time.Now()
	var in ogenmarketing.PreviewInput
	if err := c.BodyParser(&in); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	if in.Content != nil {
		if err := checkDocument(in.Content); err != nil {
			return err
		}
	}
	out, err := h.client.RenderBroadcastPreview(c.Context(), in)
	logMarketing(c, start, "RenderBroadcastPreview", "", err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

// ReviewBroadcast godoc
// @Summary  Run the checks scheduling runs, and count who the audience reaches
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  reviewResponse
// @Router   /api/marketing/broadcasts/{id}/review [get]
func (h *MarketingBroadcastsHandler) ReviewBroadcast(c *fiber.Ctx) error {
	start := time.Now()
	out, err := h.client.ReviewBroadcast(c.Context(), c.Params("id"))
	logMarketing(c, start, "ReviewBroadcast", "", err)
	return recordOrUnavailable(c, out, err, func(r *ogenmarketing.BroadcastReview, msg string) reviewResponse {
		return reviewResponse{Available: r != nil, Error: msg, BroadcastReview: r}
	})
}

type sendTestRequest struct {
	Emails    []string `json:"emails"`
	ContactID string   `json:"contactId"`
}

// SendTest godoc
// @Summary  Send the saved broadcast to up to five addresses as a test
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Param    body  body  sendTestRequest  true  "Addresses, and the contact whose fields fill the email"
// @Success  200  {object}  map[string]int
// @Router   /api/marketing/broadcasts/{id}/test [post]
func (h *MarketingBroadcastsHandler) SendTest(c *fiber.Ctx) error {
	start := time.Now()
	var req sendTestRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	emails := make([]string, 0, len(req.Emails))
	for _, e := range req.Emails {
		if e = strings.TrimSpace(e); e != "" {
			emails = append(emails, e)
		}
	}
	switch {
	case len(emails) == 0:
		return fiber.NewError(fiber.StatusUnprocessableEntity, "an address to send the test to is required")
	case len(emails) > ogenmarketing.MaxTestEmails:
		return fiber.NewError(fiber.StatusUnprocessableEntity, "a test goes to at most 5 addresses")
	}
	actor, err := marketingActor(c, h.operator)
	if err != nil {
		return err
	}
	queued, err := h.client.SendBroadcastTest(c.Context(), c.Params("id"), emails, req.ContactID, actor)
	logMarketing(c, start, "SendBroadcastTest", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(fiber.Map{"queued": queued})
}

type scheduleRequest struct {
	// SendAt nil sends now.
	SendAt *time.Time `json:"sendAt"`
}

// ScheduleBroadcast godoc
// @Summary  Schedule a draft, or send it now
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Param    body  body  scheduleRequest  true  "sendAt (RFC 3339); null sends now"
// @Success  200  {object}  ogenmarketing.ScheduleResult
// @Failure  409  "A check failed; the message names it"
// @Router   /api/marketing/broadcasts/{id}/schedule [post]
func (h *MarketingBroadcastsHandler) ScheduleBroadcast(c *fiber.Ctx) error {
	start := time.Now()
	var req scheduleRequest
	if len(c.Body()) > 0 {
		if err := c.BodyParser(&req); err != nil {
			return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
		}
	}
	actor, err := marketingActor(c, h.operator)
	if err != nil {
		return err
	}
	out, err := h.client.ScheduleBroadcast(c.Context(), c.Params("id"), req.SendAt, actor)
	logMarketing(c, start, "ScheduleBroadcast", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

// CancelBroadcast godoc
// @Summary  Return a scheduled broadcast to draft before it starts
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  ogenmarketing.Broadcast
// @Router   /api/marketing/broadcasts/{id}/cancel [post]
func (h *MarketingBroadcastsHandler) CancelBroadcast(c *fiber.Ctx) error {
	return h.transition(c, "CancelBroadcast", h.client.CancelBroadcast)
}

// StopBroadcast godoc
// @Summary  Stop a scheduled or sending broadcast; the emails not yet sent are skipped
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  ogenmarketing.Broadcast
// @Router   /api/marketing/broadcasts/{id}/stop [post]
func (h *MarketingBroadcastsHandler) StopBroadcast(c *fiber.Ctx) error {
	return h.transition(c, "StopBroadcast", h.client.StopBroadcast)
}

func (h *MarketingBroadcastsHandler) transition(c *fiber.Ctx, rpc string, call func(ctx context.Context, id, actor string) (ogenmarketing.Broadcast, error)) error {
	start := time.Now()
	actor, err := marketingActor(c, h.operator)
	if err != nil {
		return err
	}
	out, err := call(c.Context(), c.Params("id"), actor)
	logMarketing(c, start, rpc, actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

// GetReport godoc
// @Summary  What a started broadcast did: funnel, problems, opens, links, tiers
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  reportResponse
// @Router   /api/marketing/broadcasts/{id}/report [get]
func (h *MarketingBroadcastsHandler) GetReport(c *fiber.Ctx) error {
	start := time.Now()
	out, err := h.client.GetBroadcastReport(c.Context(), c.Params("id"))
	logMarketing(c, start, "GetBroadcastReport", "", err)
	return recordOrUnavailable(c, out, err, func(r *ogenmarketing.BroadcastReport, msg string) reportResponse {
		return reportResponse{Available: r != nil, Error: msg, BroadcastReport: r}
	})
}

// ListRecipients godoc
// @Summary  Page a broadcast's emails, newest first
// @Tags     marketing
// @Produce  json
// @Param    status     query  string  false  "Comma-separated email statuses"
// @Param    q          query  string  false  "Address substring"
// @Param    pageSize   query  int     false  "Page size (server-clamped)"
// @Param    pageToken  query  string  false  "Keyset cursor from a prior response"
// @Success  200  {object}  marketingPage[ogenmarketing.Recipient]
// @Router   /api/marketing/broadcasts/{id}/recipients [get]
func (h *MarketingBroadcastsHandler) ListRecipients(c *fiber.Ctx) error {
	start := time.Now()
	page, err := h.client.ListBroadcastRecipients(c.Context(), c.Params("id"), splitList(c.Query("status")),
		strings.TrimSpace(c.Query("q")), int32(c.QueryInt("pageSize", 0)), c.Query("pageToken"))
	logMarketing(c, start, "ListBroadcastRecipients", "", err)
	return listOrUnavailable(c, page.Items, page.NextPageToken, err)
}

// ListReleases godoc
// @Summary  The published releases of the website changelog, newest first
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  marketingPage[ogenmarketing.Release]
// @Router   /api/marketing/releases [get]
func (h *MarketingBroadcastsHandler) ListReleases(c *fiber.Ctx) error {
	start := time.Now()
	out, err := h.client.ListReleases(c.Context())
	logMarketing(c, start, "ListReleases", "", err)
	return listOrUnavailable(c, out, "", err)
}

// CreateFromRelease godoc
// @Summary  Build a draft from a published release
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Param    body  body  ogenmarketing.FromReleaseInput  true  "The release number, and optionally the audience and topic"
// @Success  201  {object}  ogenmarketing.Broadcast
// @Router   /api/marketing/broadcasts/from-release [post]
func (h *MarketingBroadcastsHandler) CreateFromRelease(c *fiber.Ctx) error {
	start := time.Now()
	var in ogenmarketing.FromReleaseInput
	if err := c.BodyParser(&in); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	if in.Number <= 0 {
		return fiber.NewError(fiber.StatusUnprocessableEntity, "a release number is required")
	}
	actor, err := marketingActor(c, h.operator)
	if err != nil {
		return err
	}
	out, err := h.client.CreateBroadcastFromRelease(c.Context(), in, actor)
	logMarketing(c, start, "CreateBroadcastFromRelease", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.Status(fiber.StatusCreated).JSON(out)
}

// ListImages godoc
// @Summary  Page the image library, newest first
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  marketingPage[ogenmarketing.EmailImage]
// @Router   /api/marketing/images [get]
func (h *MarketingBroadcastsHandler) ListImages(c *fiber.Ctx) error {
	start := time.Now()
	page, err := h.client.ListEmailImages(c.Context(), int32(c.QueryInt("pageSize", 0)), c.Query("pageToken"))
	logMarketing(c, start, "ListEmailImages", "", err)
	return listOrUnavailable(c, page.Items, page.NextPageToken, err)
}

// UploadImage godoc
// @Summary  Upload a PNG, JPG or GIF of up to 5 MB to the public image host
// @Tags     marketing
// @Accept   mpfd
// @Produce  json
// @Param    file  formData  file    true   "The image"
// @Param    alt   formData  string  false  "Default alt text"
// @Success  201  {object}  ogenmarketing.EmailImage
// @Router   /api/marketing/images [post]
func (h *MarketingBroadcastsHandler) UploadImage(c *fiber.Ctx) error {
	start := time.Now()
	fh, err := c.FormFile("file")
	if err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "an image file is required")
	}
	if fh.Size > ogenmarketing.MaxImageBytes {
		return fiber.NewError(fiber.StatusRequestEntityTooLarge, "the image must be at most 5 MB")
	}
	f, err := fh.Open()
	if err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "the image couldn't be read")
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, ogenmarketing.MaxImageBytes+1))
	if err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "the image couldn't be read")
	}
	switch {
	case len(data) > ogenmarketing.MaxImageBytes:
		return fiber.NewError(fiber.StatusRequestEntityTooLarge, "the image must be at most 5 MB")
	case len(data) == 0:
		return fiber.NewError(fiber.StatusUnprocessableEntity, "the image is empty")
	}
	actor, err := marketingActor(c, h.operator)
	if err != nil {
		return err
	}
	out, err := h.client.UploadEmailImage(c.Context(), data, fh.Filename, strings.TrimSpace(c.FormValue("alt")), actor)
	logMarketing(c, start, "UploadEmailImage", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.Status(fiber.StatusCreated).JSON(out)
}

// ListSavedBlocks godoc
// @Summary  Every saved block, with how many broadcasts hold a copy
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  marketingPage[ogenmarketing.SavedBlock]
// @Router   /api/marketing/saved-blocks [get]
func (h *MarketingBroadcastsHandler) ListSavedBlocks(c *fiber.Ctx) error {
	start := time.Now()
	out, err := h.client.ListSavedBlocks(c.Context())
	logMarketing(c, start, "ListSavedBlocks", "", err)
	return listOrUnavailable(c, out, "", err)
}

// CreateSavedBlock godoc
// @Summary  Save a group of blocks for reuse
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Param    body  body  ogenmarketing.SavedBlockInput  true  "Name, description and a JSON array of blocks"
// @Success  201  {object}  ogenmarketing.SavedBlock
// @Router   /api/marketing/saved-blocks [post]
func (h *MarketingBroadcastsHandler) CreateSavedBlock(c *fiber.Ctx) error {
	start := time.Now()
	in, err := parseSavedBlockBody(c)
	if err != nil {
		return err
	}
	actor, err := marketingActor(c, h.operator)
	if err != nil {
		return err
	}
	out, err := h.client.CreateSavedBlock(c.Context(), in, actor)
	logMarketing(c, start, "CreateSavedBlock", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.Status(fiber.StatusCreated).JSON(out)
}

// UpdateSavedBlock godoc
// @Summary  Replace a saved block's name, description and blocks
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Param    body  body  ogenmarketing.SavedBlockInput  true  "Name, description and a JSON array of blocks"
// @Success  200  {object}  ogenmarketing.SavedBlock
// @Router   /api/marketing/saved-blocks/{id} [put]
func (h *MarketingBroadcastsHandler) UpdateSavedBlock(c *fiber.Ctx) error {
	start := time.Now()
	in, err := parseSavedBlockBody(c)
	if err != nil {
		return err
	}
	actor, err := marketingActor(c, h.operator)
	if err != nil {
		return err
	}
	out, err := h.client.UpdateSavedBlock(c.Context(), c.Params("id"), in, actor)
	logMarketing(c, start, "UpdateSavedBlock", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

// DeleteSavedBlock godoc
// @Summary  Delete a saved block; emails holding a copy keep it
// @Tags     marketing
// @Success  204
// @Router   /api/marketing/saved-blocks/{id} [delete]
func (h *MarketingBroadcastsHandler) DeleteSavedBlock(c *fiber.Ctx) error {
	start := time.Now()
	actor, err := marketingActor(c, h.operator)
	if err != nil {
		return err
	}
	err = h.client.DeleteSavedBlock(c.Context(), c.Params("id"), actor)
	logMarketing(c, start, "DeleteSavedBlock", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.SendStatus(fiber.StatusNoContent)
}

// ListSent godoc
// @Summary  Page every marketing email sent, newest first
// @Tags     marketing
// @Produce  json
// @Param    source     query  string  false  "broadcast"
// @Param    broadcast  query  string  false  "One broadcast's emails"
// @Param    topic      query  string  false  "Topic key"
// @Param    status     query  string  false  "Comma-separated email statuses"
// @Param    from       query  string  false  "Sent at or after (RFC 3339)"
// @Param    to         query  string  false  "Sent before (RFC 3339)"
// @Param    recipient  query  string  false  "Address substring"
// @Param    pageSize   query  int     false  "Page size (server-clamped)"
// @Param    pageToken  query  string  false  "Keyset cursor from a prior response"
// @Success  200  {object}  marketingPage[ogenmarketing.SentEmail]
// @Router   /api/marketing/sent [get]
func (h *MarketingBroadcastsHandler) ListSent(c *fiber.Ctx) error {
	start := time.Now()
	f := ogenmarketing.SentFilter{
		Source:      c.Query("source"),
		BroadcastID: c.Query("broadcast"),
		Topic:       c.Query("topic"),
		Status:      splitList(c.Query("status")),
		Recipient:   strings.TrimSpace(c.Query("recipient")),
	}
	var err error
	if f.From, err = queryTime(c, "from"); err != nil {
		return err
	}
	if f.To, err = queryTime(c, "to"); err != nil {
		return err
	}
	page, err := h.client.ListSentEmails(c.Context(), f, int32(c.QueryInt("pageSize", 0)), c.Query("pageToken"))
	logMarketing(c, start, "ListSentEmails", "", err)
	return listOrUnavailable(c, page.Items, page.NextPageToken, err)
}

// GetSent godoc
// @Summary  One sent email with its body and timeline
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  sentEmailResponse
// @Router   /api/marketing/sent/{id} [get]
func (h *MarketingBroadcastsHandler) GetSent(c *fiber.Ctx) error {
	start := time.Now()
	out, err := h.client.GetSentEmail(c.Context(), c.Params("id"))
	logMarketing(c, start, "GetSentEmail", "", err)
	return recordOrUnavailable(c, out, err, func(r *ogenemail.EmailDetail, msg string) sentEmailResponse {
		return sentEmailResponse{Available: r != nil, Error: msg, EmailDetail: r}
	})
}

func parseBroadcastBody(c *fiber.Ctx) (ogenmarketing.BroadcastInput, error) {
	var in ogenmarketing.BroadcastInput
	if err := c.BodyParser(&in); err != nil {
		return in, fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	return in, checkDocument(in.Content)
}

func parseSavedBlockBody(c *fiber.Ctx) (ogenmarketing.SavedBlockInput, error) {
	var in ogenmarketing.SavedBlockInput
	if err := c.BodyParser(&in); err != nil {
		return in, fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	if strings.TrimSpace(in.Name) == "" {
		return in, fiber.NewError(fiber.StatusUnprocessableEntity, "a name is required")
	}
	return in, checkDocument(in.Blocks)
}

// checkDocument checks only the shape Ogen stores: a JSON array of blocks.
// What the blocks may hold is Ogen's to say. Absent and null are empty.
func checkDocument(raw json.RawMessage) error {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return nil
	}
	if trimmed[0] != '[' {
		return fiber.NewError(fiber.StatusBadRequest, "content must be a JSON array of blocks")
	}
	return nil
}

// splitList reads a comma-separated query value, dropping empty items.
func splitList(raw string) []string {
	var out []string
	for v := range strings.SplitSeq(raw, ",") {
		if v = strings.TrimSpace(v); v != "" {
			out = append(out, v)
		}
	}
	return out
}
