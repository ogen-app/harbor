package handlers

import (
	"database/sql"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"

	"github.com/ogen-app/harbor/src/repository/harbor"
)

const (
	maxTemplateTitle = 60
	maxTemplateBody  = 2_000
)

type feedbackTemplateRequest struct {
	Title    string `json:"title"`
	Body     string `json:"body"`
	Position int    `json:"position"`
}

// ListTemplates godoc
// @Summary  List the reply templates every admin shares
// @Tags     feedback
// @Produce  json
// @Success  200  {array}  harbor.FeedbackTemplate
// @Router   /api/feedback/templates [get]
func (h *FeedbackHandler) ListTemplates(c *fiber.Ctx) error {
	out, err := h.templates.List(c.Context())
	if err != nil {
		return err
	}
	return c.JSON(out)
}

// CreateTemplate godoc
// @Summary  Add a reply template after the existing ones
// @Tags     feedback
// @Accept   json
// @Produce  json
// @Success  201  {object}  harbor.FeedbackTemplate
// @Router   /api/feedback/templates [post]
func (h *FeedbackHandler) CreateTemplate(c *fiber.Ctx) error {
	t, err := h.templateFromBody(c)
	if err != nil {
		return err
	}
	if err := h.templates.Create(c.Context(), &t); err != nil {
		return err
	}
	return c.Status(fiber.StatusCreated).JSON(t)
}

// UpdateTemplate godoc
// @Summary  Replace a reply template's title, body and position
// @Tags     feedback
// @Accept   json
// @Produce  json
// @Success  200  {object}  harbor.FeedbackTemplate
// @Router   /api/feedback/templates/{id} [put]
func (h *FeedbackHandler) UpdateTemplate(c *fiber.Ctx) error {
	id, err := templateID(c)
	if err != nil {
		return err
	}
	t, err := h.templateFromBody(c)
	if err != nil {
		return err
	}
	t.ID = id
	if err := h.templates.Update(c.Context(), &t); err != nil {
		return templateError(err)
	}
	return c.JSON(t)
}

// DeleteTemplate godoc
// @Summary  Delete a reply template
// @Tags     feedback
// @Success  204
// @Router   /api/feedback/templates/{id} [delete]
func (h *FeedbackHandler) DeleteTemplate(c *fiber.Ctx) error {
	id, err := templateID(c)
	if err != nil {
		return err
	}
	if err := h.templates.Delete(c.Context(), id); err != nil {
		return templateError(err)
	}
	return c.SendStatus(fiber.StatusNoContent)
}

// templateFromBody validates a template and stamps the signed-in admin.
func (h *FeedbackHandler) templateFromBody(c *fiber.Ctx) (harbor.FeedbackTemplate, error) {
	var req feedbackTemplateRequest
	if err := c.BodyParser(&req); err != nil {
		return harbor.FeedbackTemplate{}, fiber.NewError(fiber.StatusBadRequest, "invalid request body")
	}
	title, body := strings.TrimSpace(req.Title), strings.TrimSpace(req.Body)
	switch {
	case title == "" || utf8.RuneCountInString(title) > maxTemplateTitle:
		return harbor.FeedbackTemplate{}, fiber.NewError(fiber.StatusUnprocessableEntity, "title must be 1 to 60 characters")
	case body == "" || utf8.RuneCountInString(body) > maxTemplateBody:
		return harbor.FeedbackTemplate{}, fiber.NewError(fiber.StatusUnprocessableEntity, "body must be 1 to 2,000 characters")
	}
	actor, err := h.actor(c)
	if err != nil {
		return harbor.FeedbackTemplate{}, err
	}
	return harbor.FeedbackTemplate{Title: title, Body: body, Position: req.Position, UpdatedBy: actor.Email}, nil
}

// templateID reads the path id; one that isn't a UUID names no template.
func templateID(c *fiber.Ctx) (string, error) {
	id, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return "", fiber.NewError(fiber.StatusNotFound, "template not found")
	}
	return id.String(), nil
}

func templateError(err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return fiber.NewError(fiber.StatusNotFound, "template not found")
	}
	return err
}
