package handlers

import (
	"cmp"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/gofiber/fiber/v2"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/ogen-app/harbor/src/logging"
	"github.com/ogen-app/harbor/src/repository/ogenmarketing"
)

// Shape limits Harbor checks before calling Ogen; Ogen owns the rules.
const (
	maxMarketingConditions = 50
	maxMarketingContactIDs = 1000
)

// MarketingAudienceHandler is the REST surface of the Audience page:
// contacts, topics, suppressions, lists and segments, and the CSV import. A
// thin adapter over Ogen's MarketingAdminService that adds the signed-in
// operator as actor_email on every write.
type MarketingAudienceHandler struct {
	client   *ogenmarketing.Client
	operator OperatorLookup
}

func NewMarketingAudienceHandler(client *ogenmarketing.Client, operator OperatorLookup) *MarketingAudienceHandler {
	return &MarketingAudienceHandler{client: client, operator: operator}
}

// Register mounts the audience routes behind auth. The fixed paths come
// before the :id routes that would otherwise claim them.
func (h *MarketingAudienceHandler) Register(app *fiber.App, requireAuth fiber.Handler) {
	app.Get("/api/marketing/contacts", requireAuth, h.ListContacts)
	app.Get("/api/marketing/contacts/count", requireAuth, h.CountContacts)
	app.Get("/api/marketing/contacts/:id", requireAuth, h.GetContact)
	app.Put("/api/marketing/contacts/:id/topics", requireAuth, h.UpdateContactTopics)
	app.Put("/api/marketing/contacts/:id/weekly-report", requireAuth, h.SetContactWeeklyReport)
	app.Post("/api/marketing/contacts/:id/unsubscribe-all", requireAuth, h.UnsubscribeContactFromAll)
	app.Post("/api/marketing/lists/:id/contacts", requireAuth, h.AddContactsToList)
	app.Delete("/api/marketing/lists/:id/contacts", requireAuth, h.RemoveContactsFromList)

	app.Get("/api/marketing/topics", requireAuth, h.ListTopics)
	app.Post("/api/marketing/topics", requireAuth, h.CreateTopic)
	app.Put("/api/marketing/topics/:key", requireAuth, h.UpdateTopic)
	app.Delete("/api/marketing/topics/:key", requireAuth, h.ArchiveTopic)

	app.Get("/api/marketing/suppressions", requireAuth, h.ListSuppressions)
	app.Delete("/api/marketing/suppressions/:id", requireAuth, h.DeleteSuppression)

	app.Get("/api/marketing/audiences", requireAuth, h.ListAudiences)
	app.Post("/api/marketing/audiences/preview", requireAuth, h.PreviewAudience)
	app.Post("/api/marketing/audiences", requireAuth, h.CreateAudience)
	app.Get("/api/marketing/audiences/:id", requireAuth, h.GetAudience)
	app.Put("/api/marketing/audiences/:id", requireAuth, h.UpdateAudience)
	app.Delete("/api/marketing/audiences/:id", requireAuth, h.DeleteAudience)

	app.Post("/api/marketing/imports/prepare", requireAuth, h.PrepareImport)
	app.Post("/api/marketing/imports/review", requireAuth, h.ReviewImport)
	app.Post("/api/marketing/imports/commit", requireAuth, h.CommitImport)
}

const marketingUnavailableMessage = "Ogen's marketing service is unreachable"

// contactsListResponse is one page of contacts. The first page (no pageToken)
// also carries the matching total and each topic's reach, for the "N of M"
// count and the reach meters.
type contactsListResponse struct {
	Available     bool                       `json:"available"`
	Error         string                     `json:"error,omitempty"`
	Items         []ogenmarketing.Contact    `json:"items"`
	NextPageToken string                     `json:"nextPageToken"`
	Total         *int32                     `json:"total,omitempty"`
	Topics        []ogenmarketing.TopicReach `json:"topics,omitempty"`
}

type contactsCountResponse struct {
	Available bool                       `json:"available"`
	Error     string                     `json:"error,omitempty"`
	Total     int32                      `json:"total"`
	Topics    []ogenmarketing.TopicReach `json:"topics"`
}

// contactDetailResponse and audienceResponse carry the record's fields at the
// top level beside available; they are absent while Ogen is unreachable.
type contactDetailResponse struct {
	Available bool   `json:"available"`
	Error     string `json:"error,omitempty"`
	*ogenmarketing.ContactDetail
}

type audienceResponse struct {
	Available bool   `json:"available"`
	Error     string `json:"error,omitempty"`
	*ogenmarketing.Audience
}

type topicsResponse struct {
	Available bool                  `json:"available"`
	Error     string                `json:"error,omitempty"`
	Items     []ogenmarketing.Topic `json:"items"`
}

type suppressionsResponse struct {
	Available     bool                        `json:"available"`
	Error         string                      `json:"error,omitempty"`
	Items         []ogenmarketing.Suppression `json:"items"`
	NextPageToken string                      `json:"nextPageToken"`
}

type audiencesResponse struct {
	Available bool                     `json:"available"`
	Error     string                   `json:"error,omitempty"`
	Items     []ogenmarketing.Audience `json:"items"`
}

// ListContacts godoc
// @Summary  Page the marketing contacts, filtered and searched
// @Tags     marketing
// @Produce  json
// @Param    filters    query  string  false  "JSON array of {field, op, values} conditions, ANDed"
// @Param    q          query  string  false  "Name or email substring"
// @Param    audience   query  string  false  "Members of this list or segment"
// @Param    pageSize   query  int     false  "Page size (server-clamped)"
// @Param    pageToken  query  string  false  "Keyset cursor from a prior response"
// @Success  200  {object}  contactsListResponse
// @Router   /api/marketing/contacts [get]
func (h *MarketingAudienceHandler) ListContacts(c *fiber.Ctx) error {
	start := time.Now()
	q, err := contactQuery(c)
	if err != nil {
		return err
	}
	pageToken := c.Query("pageToken")

	var (
		wg       sync.WaitGroup
		page     ogenmarketing.ContactPage
		count    ogenmarketing.ContactCount
		countErr error
	)
	if pageToken == "" {
		wg.Go(func() { count, countErr = h.client.CountContacts(c.Context(), q) })
	}
	page, err = h.client.ListContacts(c.Context(), q, int32(c.QueryInt("pageSize", 0)), pageToken)
	wg.Wait()
	err = cmp.Or(err, countErr)
	logMarketing(c, start, "ListContacts", "", err)
	if err != nil {
		if isMarketingUnavailable(err) {
			return c.JSON(contactsListResponse{Error: marketingUnavailableMessage, Items: []ogenmarketing.Contact{}})
		}
		return mapMarketingError(err)
	}
	out := contactsListResponse{Available: true, Items: page.Items, NextPageToken: page.NextPageToken}
	if pageToken == "" {
		out.Total, out.Topics = &count.Total, count.Topics
	}
	return c.JSON(out)
}

// CountContacts godoc
// @Summary  Count contacts and each topic's reach among them
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  contactsCountResponse
// @Router   /api/marketing/contacts/count [get]
func (h *MarketingAudienceHandler) CountContacts(c *fiber.Ctx) error {
	start := time.Now()
	q, err := contactQuery(c)
	if err != nil {
		return err
	}
	res, err := h.client.CountContacts(c.Context(), q)
	logMarketing(c, start, "CountContacts", "", err)
	if err != nil {
		if isMarketingUnavailable(err) {
			return c.JSON(contactsCountResponse{Error: marketingUnavailableMessage, Topics: []ogenmarketing.TopicReach{}})
		}
		return mapMarketingError(err)
	}
	return c.JSON(contactsCountResponse{Available: true, Total: res.Total, Topics: res.Topics})
}

// GetContact godoc
// @Summary  Read one contact with its lists, suppressions and recent email
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  contactDetailResponse
// @Router   /api/marketing/contacts/{id} [get]
func (h *MarketingAudienceHandler) GetContact(c *fiber.Ctx) error {
	start := time.Now()
	out, err := h.client.GetContact(c.Context(), c.Params("id"))
	logMarketing(c, start, "GetContact", "", err)
	if err != nil {
		if isMarketingUnavailable(err) {
			return c.JSON(contactDetailResponse{Error: marketingUnavailableMessage})
		}
		return mapMarketingError(err)
	}
	return c.JSON(contactDetailResponse{Available: true, ContactDetail: &out})
}

type contactTopicsRequest struct {
	Topics map[string]bool `json:"topics"`
}

// UpdateContactTopics godoc
// @Summary  Turn topics on or off for a contact; topics not named are unchanged
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Success  200  {object}  ogenmarketing.Contact
// @Router   /api/marketing/contacts/{id}/topics [put]
func (h *MarketingAudienceHandler) UpdateContactTopics(c *fiber.Ctx) error {
	start := time.Now()
	var req contactTopicsRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	if len(req.Topics) == 0 {
		return fiber.NewError(fiber.StatusUnprocessableEntity, "topics are required")
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.UpdateContactTopics(c.Context(), c.Params("id"), req.Topics, actor)
	logMarketing(c, start, "UpdateContactTopics", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

type weeklyReportRequest struct {
	TenantID string `json:"tenantId"`
	On       bool   `json:"on"`
}

// SetContactWeeklyReport godoc
// @Summary  Turn the weekly report on or off for one workspace the contact owns
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Success  200  {object}  ogenmarketing.Contact
// @Router   /api/marketing/contacts/{id}/weekly-report [put]
func (h *MarketingAudienceHandler) SetContactWeeklyReport(c *fiber.Ctx) error {
	start := time.Now()
	var req weeklyReportRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	if strings.TrimSpace(req.TenantID) == "" {
		return fiber.NewError(fiber.StatusUnprocessableEntity, "tenantId is required")
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.SetContactWeeklyReport(c.Context(), c.Params("id"), req.TenantID, req.On, actor)
	logMarketing(c, start, "SetContactWeeklyReport", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

// UnsubscribeContactFromAll godoc
// @Summary  Unsubscribe a contact from all marketing email
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  ogenmarketing.Contact
// @Router   /api/marketing/contacts/{id}/unsubscribe-all [post]
func (h *MarketingAudienceHandler) UnsubscribeContactFromAll(c *fiber.Ctx) error {
	start := time.Now()
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.UnsubscribeContactFromAll(c.Context(), c.Params("id"), actor)
	logMarketing(c, start, "UnsubscribeContactFromAll", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

type listMembersRequest struct {
	ContactIDs []string `json:"contactIds"`
}

// AddContactsToList godoc
// @Summary  Add contacts to a static list
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Router   /api/marketing/lists/{id}/contacts [post]
func (h *MarketingAudienceHandler) AddContactsToList(c *fiber.Ctx) error {
	start := time.Now()
	ids, err := parseContactIDs(c)
	if err != nil {
		return err
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	added, err := h.client.AddContactsToList(c.Context(), c.Params("id"), ids, actor)
	logMarketing(c, start, "AddContactsToList", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(fiber.Map{"added": added})
}

// RemoveContactsFromList godoc
// @Summary  Remove contacts from a static list
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Router   /api/marketing/lists/{id}/contacts [delete]
func (h *MarketingAudienceHandler) RemoveContactsFromList(c *fiber.Ctx) error {
	start := time.Now()
	ids, err := parseContactIDs(c)
	if err != nil {
		return err
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	removed, err := h.client.RemoveContactsFromList(c.Context(), c.Params("id"), ids, actor)
	logMarketing(c, start, "RemoveContactsFromList", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(fiber.Map{"removed": removed})
}

// ListTopics godoc
// @Summary  List every topic with its reach, archived ones last
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  topicsResponse
// @Router   /api/marketing/topics [get]
func (h *MarketingAudienceHandler) ListTopics(c *fiber.Ctx) error {
	start := time.Now()
	items, err := h.client.ListTopics(c.Context())
	logMarketing(c, start, "ListTopics", "", err)
	if err != nil {
		if isMarketingUnavailable(err) {
			return c.JSON(topicsResponse{Error: marketingUnavailableMessage, Items: []ogenmarketing.Topic{}})
		}
		return mapMarketingError(err)
	}
	return c.JSON(topicsResponse{Available: true, Items: items})
}

// CreateTopic godoc
// @Summary  Add a topic (its key and default for new contacts are fixed)
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Success  201  {object}  ogenmarketing.Topic
// @Router   /api/marketing/topics [post]
func (h *MarketingAudienceHandler) CreateTopic(c *fiber.Ctx) error {
	start := time.Now()
	var in ogenmarketing.TopicInput
	if err := c.BodyParser(&in); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.CreateTopic(c.Context(), in, actor)
	logMarketing(c, start, "CreateTopic", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.Status(fiber.StatusCreated).JSON(out)
}

// UpdateTopic godoc
// @Summary  Rename, describe or reorder a topic
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Success  200  {object}  ogenmarketing.Topic
// @Router   /api/marketing/topics/{key} [put]
func (h *MarketingAudienceHandler) UpdateTopic(c *fiber.Ctx) error {
	start := time.Now()
	var in ogenmarketing.TopicInput
	if err := c.BodyParser(&in); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.UpdateTopic(c.Context(), c.Params("key"), in, actor)
	logMarketing(c, start, "UpdateTopic", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

// ArchiveTopic godoc
// @Summary  Archive a topic: hidden from preferences, and sends naming it stop
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  ogenmarketing.Topic
// @Router   /api/marketing/topics/{key} [delete]
func (h *MarketingAudienceHandler) ArchiveTopic(c *fiber.Ctx) error {
	start := time.Now()
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.ArchiveTopic(c.Context(), c.Params("key"), actor)
	logMarketing(c, start, "ArchiveTopic", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

// ListSuppressions godoc
// @Summary  Page the suppressed addresses, newest first
// @Tags     marketing
// @Produce  json
// @Param    q          query  string  false  "Address substring"
// @Param    scope      query  string  false  "marketing | all"
// @Param    pageToken  query  string  false  "Keyset cursor from a prior response"
// @Success  200  {object}  suppressionsResponse
// @Router   /api/marketing/suppressions [get]
func (h *MarketingAudienceHandler) ListSuppressions(c *fiber.Ctx) error {
	start := time.Now()
	res, err := h.client.ListSuppressions(c.Context(), c.Query("q"), c.Query("scope"), int32(c.QueryInt("pageSize", 0)), c.Query("pageToken"))
	logMarketing(c, start, "ListSuppressions", "", err)
	if err != nil {
		if isMarketingUnavailable(err) {
			return c.JSON(suppressionsResponse{Error: marketingUnavailableMessage, Items: []ogenmarketing.Suppression{}})
		}
		return mapMarketingError(err)
	}
	return c.JSON(suppressionsResponse{Available: true, Items: res.Items, NextPageToken: res.NextPageToken})
}

// DeleteSuppression godoc
// @Summary  Remove a suppression, so the address gets email again
// @Tags     marketing
// @Success  204
// @Router   /api/marketing/suppressions/{id} [delete]
func (h *MarketingAudienceHandler) DeleteSuppression(c *fiber.Ctx) error {
	start := time.Now()
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	err = h.client.DeleteSuppression(c.Context(), c.Params("id"), actor)
	logMarketing(c, start, "DeleteSuppression", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.SendStatus(fiber.StatusNoContent)
}

// ListAudiences godoc
// @Summary  List the lists and segments with their live counts
// @Tags     marketing
// @Produce  json
// @Param    kind  query  string  false  "list | segment"
// @Success  200  {object}  audiencesResponse
// @Router   /api/marketing/audiences [get]
func (h *MarketingAudienceHandler) ListAudiences(c *fiber.Ctx) error {
	start := time.Now()
	items, err := h.client.ListAudiences(c.Context(), c.Query("kind"))
	logMarketing(c, start, "ListAudiences", "", err)
	if err != nil {
		if isMarketingUnavailable(err) {
			return c.JSON(audiencesResponse{Error: marketingUnavailableMessage, Items: []ogenmarketing.Audience{}})
		}
		return mapMarketingError(err)
	}
	return c.JSON(audiencesResponse{Available: true, Items: items})
}

// GetAudience godoc
// @Summary  Read one list or segment
// @Tags     marketing
// @Produce  json
// @Success  200  {object}  audienceResponse
// @Router   /api/marketing/audiences/{id} [get]
func (h *MarketingAudienceHandler) GetAudience(c *fiber.Ctx) error {
	start := time.Now()
	out, err := h.client.GetAudience(c.Context(), c.Params("id"))
	logMarketing(c, start, "GetAudience", "", err)
	if err != nil {
		if isMarketingUnavailable(err) {
			return c.JSON(audienceResponse{Error: marketingUnavailableMessage})
		}
		return mapMarketingError(err)
	}
	return c.JSON(audienceResponse{Available: true, Audience: &out})
}

// CreateAudience godoc
// @Summary  Add a list (optionally synced from a tenant group) or a segment
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Success  201  {object}  ogenmarketing.Audience
// @Router   /api/marketing/audiences [post]
func (h *MarketingAudienceHandler) CreateAudience(c *fiber.Ctx) error {
	start := time.Now()
	in, err := parseAudienceBody(c)
	if err != nil {
		return err
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.CreateAudience(c.Context(), in, actor)
	logMarketing(c, start, "CreateAudience", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.Status(fiber.StatusCreated).JSON(out)
}

// UpdateAudience godoc
// @Summary  Replace a list's name, or a segment's name and rules
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Success  200  {object}  ogenmarketing.Audience
// @Router   /api/marketing/audiences/{id} [put]
func (h *MarketingAudienceHandler) UpdateAudience(c *fiber.Ctx) error {
	start := time.Now()
	in, err := parseAudienceBody(c)
	if err != nil {
		return err
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.UpdateAudience(c.Context(), c.Params("id"), in, actor)
	logMarketing(c, start, "UpdateAudience", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

// DeleteAudience godoc
// @Summary  Delete a list or segment
// @Tags     marketing
// @Success  204
// @Router   /api/marketing/audiences/{id} [delete]
func (h *MarketingAudienceHandler) DeleteAudience(c *fiber.Ctx) error {
	start := time.Now()
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	err = h.client.DeleteAudience(c.Context(), c.Params("id"), actor)
	logMarketing(c, start, "DeleteAudience", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.SendStatus(fiber.StatusNoContent)
}

type previewRequest struct {
	Rules      *ogenmarketing.Rules `json:"rules"`
	AudienceID string               `json:"audienceId"`
}

// PreviewAudience godoc
// @Summary  Count unsaved rules or a saved audience: matches, workspaces, first matches, reach per topic
// @Tags     marketing
// @Accept   json
// @Produce  json
// @Success  200  {object}  ogenmarketing.Preview
// @Router   /api/marketing/audiences/preview [post]
func (h *MarketingAudienceHandler) PreviewAudience(c *fiber.Ctx) error {
	start := time.Now()
	var req previewRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	if req.Rules == nil && strings.TrimSpace(req.AudienceID) == "" {
		return fiber.NewError(fiber.StatusUnprocessableEntity, "rules or audienceId is required")
	}
	if err := checkRules(req.Rules); err != nil {
		return err
	}
	out, err := h.client.PreviewAudience(c.Context(), req.Rules, req.AudienceID)
	logMarketing(c, start, "PreviewAudience", "", err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

// PrepareImport godoc
// @Summary  Read an uploaded CSV's headers, row count and first rows
// @Tags     marketing
// @Accept   mpfd
// @Produce  json
// @Param    file  formData  file  true  "The CSV, at most 10 MiB"
// @Success  200  {object}  ogenmarketing.ImportPreparation
// @Router   /api/marketing/imports/prepare [post]
func (h *MarketingAudienceHandler) PrepareImport(c *fiber.Ctx) error {
	start := time.Now()
	csv, err := importFile(c)
	if err != nil {
		return err
	}
	out, err := h.client.PrepareImport(c.Context(), csv)
	logMarketing(c, start, "PrepareImport", "", err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

type reviewImportOptions struct {
	Mapping ogenmarketing.ImportMapping `json:"mapping"`
}

// ReviewImport godoc
// @Summary  Dry-run an import: how many rows are new, existing, suppressed or invalid
// @Tags     marketing
// @Accept   mpfd
// @Produce  json
// @Param    file     formData  file    true  "The CSV, at most 10 MiB"
// @Param    options  formData  string  true  "JSON {mapping}"
// @Success  200  {object}  ogenmarketing.ImportReview
// @Router   /api/marketing/imports/review [post]
func (h *MarketingAudienceHandler) ReviewImport(c *fiber.Ctx) error {
	start := time.Now()
	csv, err := importFile(c)
	if err != nil {
		return err
	}
	var opts reviewImportOptions
	if err := importOptions(c, &opts); err != nil {
		return err
	}
	out, err := h.client.ReviewImport(c.Context(), csv, opts.Mapping)
	logMarketing(c, start, "ReviewImport", "", err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

// CommitImport godoc
// @Summary  Import the contacts with their consent, topics and list
// @Tags     marketing
// @Accept   mpfd
// @Produce  json
// @Param    file     formData  file    true  "The CSV, at most 10 MiB"
// @Param    options  formData  string  true  "JSON {mapping, consent, topics, listId, newListName, skipConfirmation}"
// @Success  200  {object}  ogenmarketing.ImportResult
// @Router   /api/marketing/imports/commit [post]
func (h *MarketingAudienceHandler) CommitImport(c *fiber.Ctx) error {
	start := time.Now()
	csv, err := importFile(c)
	if err != nil {
		return err
	}
	var opts ogenmarketing.ImportCommit
	if err := importOptions(c, &opts); err != nil {
		return err
	}
	actor, err := h.actor(c)
	if err != nil {
		return err
	}
	out, err := h.client.CommitImport(c.Context(), csv, opts, actor)
	logMarketing(c, start, "CommitImport", actor, err)
	if err != nil {
		return mapMarketingError(err)
	}
	return c.JSON(out)
}

func (h *MarketingAudienceHandler) actor(c *fiber.Ctx) (string, error) {
	return marketingActor(c, h.operator)
}

// marketingActor is the signed-in operator's email. Without one the write
// can't be attributed, so it is refused.
func marketingActor(c *fiber.Ctx, operator OperatorLookup) (string, error) {
	if operator == nil {
		return "", fiber.NewError(fiber.StatusUnauthorized, "authentication required")
	}
	email, err := operator(c)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(email) == "" {
		return "", fiber.NewError(fiber.StatusUnauthorized, "authentication required")
	}
	return email, nil
}

// contactQuery reads the contacts filter from the query: `filters` is a JSON
// array of conditions, as ListContacts takes them.
func contactQuery(c *fiber.Ctx) (ogenmarketing.ContactQuery, error) {
	q := ogenmarketing.ContactQuery{Query: strings.TrimSpace(c.Query("q")), AudienceID: c.Query("audience")}
	if raw := c.Query("filters"); raw != "" {
		if err := json.Unmarshal([]byte(raw), &q.Conditions); err != nil {
			return q, fiber.NewError(fiber.StatusBadRequest, "filters must be a JSON array of conditions")
		}
	}
	if len(q.Conditions) > maxMarketingConditions {
		return q, fiber.NewError(fiber.StatusUnprocessableEntity, "at most 50 filters")
	}
	return q, nil
}

func parseContactIDs(c *fiber.Ctx) ([]string, error) {
	var req listMembersRequest
	if err := c.BodyParser(&req); err != nil {
		return nil, fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	switch {
	case len(req.ContactIDs) == 0:
		return nil, fiber.NewError(fiber.StatusUnprocessableEntity, "contactIds are required")
	case len(req.ContactIDs) > maxMarketingContactIDs:
		return nil, fiber.NewError(fiber.StatusUnprocessableEntity, "at most 1,000 contacts at a time")
	}
	return req.ContactIDs, nil
}

func parseAudienceBody(c *fiber.Ctx) (ogenmarketing.AudienceInput, error) {
	var in ogenmarketing.AudienceInput
	if err := c.BodyParser(&in); err != nil {
		return in, fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	return in, checkRules(in.Rules)
}

func checkRules(r *ogenmarketing.Rules) error {
	if r != nil && len(r.Conditions) > maxMarketingConditions {
		return fiber.NewError(fiber.StatusUnprocessableEntity, "at most 50 rules")
	}
	return nil
}

// importFile reads the uploaded CSV from the multipart field "file".
func importFile(c *fiber.Ctx) ([]byte, error) {
	fh, err := c.FormFile("file")
	if err != nil {
		return nil, fiber.NewError(fiber.StatusBadRequest, "a CSV file is required")
	}
	if fh.Size > ogenmarketing.MaxCSVBytes {
		return nil, fiber.NewError(fiber.StatusRequestEntityTooLarge, "the CSV must be at most 10 MB")
	}
	f, err := fh.Open()
	if err != nil {
		return nil, fiber.NewError(fiber.StatusBadRequest, "the CSV couldn't be read")
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, ogenmarketing.MaxCSVBytes+1))
	if err != nil {
		return nil, fiber.NewError(fiber.StatusBadRequest, "the CSV couldn't be read")
	}
	if len(data) > ogenmarketing.MaxCSVBytes {
		return nil, fiber.NewError(fiber.StatusRequestEntityTooLarge, "the CSV must be at most 10 MB")
	}
	if len(data) == 0 {
		return nil, fiber.NewError(fiber.StatusUnprocessableEntity, "the CSV is empty")
	}
	return data, nil
}

// importOptions decodes the multipart field "options", a JSON object.
func importOptions(c *fiber.Ctx, v any) error {
	raw := c.FormValue("options")
	if raw == "" {
		return fiber.NewError(fiber.StatusBadRequest, "options are required")
	}
	if err := json.Unmarshal([]byte(raw), v); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "options must be a JSON object")
	}
	return nil
}

// isMarketingUnavailable reports whether err means Ogen can't be reached right
// now: the client is unconfigured, the call failed with Unavailable or a
// deadline, or the Ogen it reached predates MarketingAdminService.
func isMarketingUnavailable(err error) bool {
	switch status.Code(err) {
	case codes.Unavailable, codes.DeadlineExceeded, codes.Unimplemented:
		return true
	}
	return errors.Is(err, ogenmarketing.ErrUnavailable)
}

// mapMarketingError translates client and gRPC errors to HTTP. Ogen's message
// is passed through for the codes the UI shows inline.
func mapMarketingError(err error) error {
	if isMarketingUnavailable(err) {
		return fiber.NewError(fiber.StatusServiceUnavailable, marketingUnavailableMessage)
	}
	st, ok := status.FromError(err)
	if !ok {
		return err
	}
	switch st.Code() {
	case codes.InvalidArgument:
		return fiber.NewError(fiber.StatusBadRequest, st.Message())
	case codes.NotFound:
		return fiber.NewError(fiber.StatusNotFound, cmp.Or(st.Message(), "not found"))
	case codes.FailedPrecondition, codes.AlreadyExists:
		return fiber.NewError(fiber.StatusConflict, st.Message())
	case codes.Unauthenticated:
		return fiber.NewError(fiber.StatusBadGateway, "marketing service authentication failed")
	default:
		return fiber.NewError(fiber.StatusBadGateway, "marketing request failed")
	}
}

// logMarketing emits one line per call: the RPC, the actor of a write, and
// the outcome.
func logMarketing(c *fiber.Ctx, start time.Time, rpc, actor string, err error) {
	attrs := []any{logging.AttrComponent, "marketing", "rpc", rpc, "duration_ms", time.Since(start).Milliseconds(), "code", status.Code(err).String()}
	if actor != "" {
		attrs = append(attrs, "actor", actor)
	}
	slog.InfoContext(c.Context(), "marketing request", attrs...)
}
