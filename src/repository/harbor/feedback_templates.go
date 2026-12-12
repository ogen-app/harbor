package harbor

import (
	"context"
	"database/sql"
	"time"

	"github.com/uptrace/bun"
)

// FeedbackTemplate is a reply template every admin shares in the feedback
// inbox.
type FeedbackTemplate struct {
	bun.BaseModel `bun:"table:feedback_reply_templates,alias:frt"`

	ID        string    `bun:"id,pk,type:uuid,default:gen_random_uuid()" json:"id"`
	Title     string    `bun:"title,notnull"                             json:"title"`
	Body      string    `bun:"body,notnull"                              json:"body"`
	Position  int       `bun:"position,notnull"                          json:"position"`
	UpdatedBy string    `bun:"updated_by,notnull"                        json:"updatedBy"`
	CreatedAt time.Time `bun:"created_at,notnull,default:current_timestamp" json:"createdAt"`
	UpdatedAt time.Time `bun:"updated_at,notnull,default:current_timestamp" json:"updatedAt"`
}

// FeedbackTemplateRepository stores the reply templates in Harbor's own
// database. Update and Delete return sql.ErrNoRows for an unknown id.
type FeedbackTemplateRepository interface {
	// List returns every template in picker order.
	List(ctx context.Context) ([]FeedbackTemplate, error)
	// Create adds t after the existing ones and scans the stored row back.
	Create(ctx context.Context, t *FeedbackTemplate) error
	// Update replaces t's title, body and position and scans the row back.
	Update(ctx context.Context, t *FeedbackTemplate) error
	Delete(ctx context.Context, id string) error
}

type feedbackTemplateRepository struct{ db *bun.DB }

func NewFeedbackTemplateRepository(db *bun.DB) FeedbackTemplateRepository {
	return &feedbackTemplateRepository{db: db}
}

func (r *feedbackTemplateRepository) List(ctx context.Context) ([]FeedbackTemplate, error) {
	out := []FeedbackTemplate{}
	err := r.db.NewSelect().Model(&out).Order("frt.position", "frt.created_at", "frt.id").Scan(ctx)
	return out, err
}

func (r *feedbackTemplateRepository) Create(ctx context.Context, t *FeedbackTemplate) error {
	_, err := r.db.NewInsert().Model(t).
		ExcludeColumn("id", "created_at", "updated_at").
		Value("position", "(SELECT COALESCE(max(position), 0) + 1 FROM feedback_reply_templates)").
		Returning("*").
		Exec(ctx)
	return err
}

func (r *feedbackTemplateRepository) Update(ctx context.Context, t *FeedbackTemplate) error {
	res, err := r.db.NewUpdate().Model(t).
		Column("title", "body", "position", "updated_by").
		Set("updated_at = now()").
		WherePK().
		Returning("*").
		Exec(ctx)
	if err != nil {
		return err
	}
	return oneRow(res)
}

func (r *feedbackTemplateRepository) Delete(ctx context.Context, id string) error {
	res, err := r.db.NewDelete().Model((*FeedbackTemplate)(nil)).Where("frt.id = ?", id).Exec(ctx)
	if err != nil {
		return err
	}
	return oneRow(res)
}

// oneRow turns a write that matched nothing into sql.ErrNoRows.
func oneRow(res sql.Result) error {
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}
