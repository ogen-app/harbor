package harbor

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect/pgdialect"
)

// LinearIssue is a linked Linear issue as Linear last described it.
type LinearIssue struct {
	bun.BaseModel `bun:"table:linear_issues,alias:li"`

	IssueID         string     `bun:"issue_id,pk"        json:"issueId"`
	Identifier      string     `bun:"identifier,notnull" json:"identifier"`
	TeamID          string     `bun:"team_id"            json:"teamId"`
	TeamKey         string     `bun:"team_key"           json:"teamKey"`
	Title           string     `bun:"title"              json:"title"`
	URL             string     `bun:"url"                json:"url"`
	StateID         string     `bun:"state_id"           json:"stateId"`
	StateName       string     `bun:"state_name"         json:"stateName"`
	StateType       string     `bun:"state_type"         json:"stateType"`
	AssigneeName    string     `bun:"assignee_name"      json:"assigneeName"`
	ProjectID       string     `bun:"project_id"         json:"projectId"`
	ProjectName     string     `bun:"project_name"       json:"projectName"`
	Priority        int        `bun:"priority"           json:"priority"`
	CycleName       string     `bun:"cycle_name"         json:"cycleName"`
	CycleEndsAt     *time.Time `bun:"cycle_ends_at"      json:"cycleEndsAt"`
	DuplicateOfID   string     `bun:"duplicate_of_id"    json:"duplicateOfId"`
	LinearUpdatedAt *time.Time `bun:"linear_updated_at"  json:"linearUpdatedAt"`
	SyncedAt        time.Time  `bun:"synced_at,notnull,default:current_timestamp" json:"syncedAt"`
	DeletedAt       *time.Time `bun:"deleted_at"         json:"deletedAt"`
}

// LinearIssueEvent is one change in an issue's Linear history.
type LinearIssueEvent struct {
	bun.BaseModel `bun:"table:linear_issue_events,alias:lie"`

	ID        string    `bun:"id,pk,type:uuid,default:gen_random_uuid()" json:"id"`
	IssueID   string    `bun:"issue_id,notnull" json:"issueId"`
	Field     string    `bun:"field,notnull"    json:"field"`
	FromValue string    `bun:"from_value"       json:"from"`
	ToValue   string    `bun:"to_value"         json:"to"`
	ActorName string    `bun:"actor_name"       json:"actorName"`
	At        time.Time `bun:"at,notnull,default:current_timestamp" json:"at"`
}

// LinearDefaults is where new issues for one feedback type go.
type LinearDefaults struct {
	TeamID    string   `json:"teamId"`
	ProjectID string   `json:"projectId"`
	LabelIDs  []string `json:"labelIds"`
}

// LinearMapping says how a linked issue's state moves its feedback: "auto"
// moves it, "suggest" asks an admin. Done is always a suggestion.
type LinearMapping struct {
	Unstarted string `json:"unstarted"`
	Started   string `json:"started"`
}

// LinearConnection is the integration's health, written by the webhook, the
// reconcile job and the connect/disconnect actions.
type LinearConnection struct {
	WorkspaceName    string     `json:"workspaceName,omitempty"`
	LastWebhookAt    *time.Time `json:"lastWebhookAt,omitempty"`
	LastReconcileAt  *time.Time `json:"lastReconcileAt,omitempty"`
	ReconcileIssues  int        `json:"reconcileIssues,omitempty"`
	ReconcileChanges int        `json:"reconcileChanges,omitempty"`
	RevokedAt        *time.Time `json:"revokedAt,omitempty"`
	DisconnectedAt   *time.Time `json:"disconnectedAt,omitempty"`
}

// LinearSettings is the one settings row.
type LinearSettings struct {
	bun.BaseModel `bun:"table:linear_settings,alias:ls"`

	ID         bool                      `bun:"id,pk"                  json:"-"`
	Defaults   map[string]LinearDefaults `bun:"defaults,type:jsonb"    json:"defaults"`
	Mapping    LinearMapping             `bun:"mapping,type:jsonb"     json:"mapping"`
	Connection LinearConnection          `bun:"connection,type:jsonb"  json:"connection"`
	UpdatedBy  string                    `bun:"updated_by"             json:"updatedBy"`
	UpdatedAt  time.Time                 `bun:"updated_at"             json:"updatedAt"`
}

// LinearRepository stores what Harbor knows about linked Linear issues.
type LinearRepository interface {
	// Issue returns the stored issue, or nil when Harbor isn't tracking it.
	Issue(ctx context.Context, issueID string) (*LinearIssue, error)
	// Issues returns the stored issues among ids (deleted ones included).
	Issues(ctx context.Context, ids []string) ([]LinearIssue, error)
	UpsertIssue(ctx context.Context, i *LinearIssue) error
	MarkDeleted(ctx context.Context, issueID string, at time.Time) error
	AddEvents(ctx context.Context, events []LinearIssueEvent) error
	// Events returns the issues' history, newest first, at most limit rows.
	Events(ctx context.Context, issueIDs []string, limit int) ([]LinearIssueEvent, error)
	// DuplicatesOf lists the live issues Linear marked duplicates of issueID.
	DuplicatesOf(ctx context.Context, issueID string) ([]LinearIssue, error)
	// DueForReconcile lists the live issues still open, or changed in Linear
	// since (not merely synced: a reconcile refreshes synced_at every run).
	DueForReconcile(ctx context.Context, since time.Time) ([]string, error)
	Settings(ctx context.Context) (LinearSettings, error)
	SaveSettings(ctx context.Context, defaults map[string]LinearDefaults, mapping LinearMapping, updatedBy string) (LinearSettings, error)
	// PatchConnection merges fields into the connection metadata; a nil value
	// clears that field.
	PatchConnection(ctx context.Context, patch map[string]any) error
}

type linearRepository struct{ db *bun.DB }

func NewLinearRepository(db *bun.DB) LinearRepository { return &linearRepository{db: db} }

func (r *linearRepository) Issue(ctx context.Context, issueID string) (*LinearIssue, error) {
	i := new(LinearIssue)
	err := r.db.NewSelect().Model(i).Where("li.issue_id = ?", issueID).Scan(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return i, err
}

func (r *linearRepository) Issues(ctx context.Context, ids []string) ([]LinearIssue, error) {
	out := []LinearIssue{}
	if len(ids) == 0 {
		return out, nil
	}
	err := r.db.NewSelect().Model(&out).Where("li.issue_id IN (?)", bun.List(ids)).Scan(ctx)
	return out, err
}

func (r *linearRepository) UpsertIssue(ctx context.Context, i *LinearIssue) error {
	_, err := r.db.NewInsert().Model(i).
		On("CONFLICT (issue_id) DO UPDATE").
		Set("identifier = EXCLUDED.identifier, team_id = EXCLUDED.team_id, team_key = EXCLUDED.team_key").
		Set("title = EXCLUDED.title, url = EXCLUDED.url").
		Set("state_id = EXCLUDED.state_id, state_name = EXCLUDED.state_name, state_type = EXCLUDED.state_type").
		Set("assignee_name = EXCLUDED.assignee_name, project_id = EXCLUDED.project_id, project_name = EXCLUDED.project_name").
		Set("priority = EXCLUDED.priority, cycle_name = EXCLUDED.cycle_name, cycle_ends_at = EXCLUDED.cycle_ends_at").
		Set("duplicate_of_id = EXCLUDED.duplicate_of_id, linear_updated_at = EXCLUDED.linear_updated_at").
		Set("synced_at = now(), deleted_at = NULL").
		Exec(ctx)
	return err
}

func (r *linearRepository) MarkDeleted(ctx context.Context, issueID string, at time.Time) error {
	_, err := r.db.NewUpdate().Model((*LinearIssue)(nil)).
		Set("deleted_at = ?", at).
		Where("li.issue_id = ?", issueID).
		Exec(ctx)
	return err
}

func (r *linearRepository) AddEvents(ctx context.Context, events []LinearIssueEvent) error {
	if len(events) == 0 {
		return nil
	}
	_, err := r.db.NewInsert().Model(&events).ExcludeColumn("id").Exec(ctx)
	return err
}

func (r *linearRepository) Events(ctx context.Context, issueIDs []string, limit int) ([]LinearIssueEvent, error) {
	out := []LinearIssueEvent{}
	if len(issueIDs) == 0 {
		return out, nil
	}
	err := r.db.NewSelect().Model(&out).
		Where("lie.issue_id IN (?)", bun.List(issueIDs)).
		Order("lie.at DESC", "lie.id DESC").
		Limit(limit).
		Scan(ctx)
	return out, err
}

func (r *linearRepository) DuplicatesOf(ctx context.Context, issueID string) ([]LinearIssue, error) {
	out := []LinearIssue{}
	err := r.db.NewSelect().Model(&out).
		Where("li.duplicate_of_id = ?", issueID).
		Where("li.deleted_at IS NULL").
		Order("li.identifier").
		Scan(ctx)
	return out, err
}

func (r *linearRepository) DueForReconcile(ctx context.Context, since time.Time) ([]string, error) {
	var ids []string
	err := r.db.NewSelect().Model((*LinearIssue)(nil)).Column("issue_id").
		Where("li.deleted_at IS NULL").
		Where("(li.state_type NOT IN ('completed', 'canceled') OR li.linear_updated_at >= ?)", since).
		Order("li.issue_id").
		Scan(ctx, &ids)
	return ids, err
}

func (r *linearRepository) Settings(ctx context.Context) (LinearSettings, error) {
	var s LinearSettings
	err := r.db.NewSelect().Model(&s).Where("ls.id").Scan(ctx)
	if s.Defaults == nil {
		s.Defaults = map[string]LinearDefaults{}
	}
	return s, err
}

func (r *linearRepository) SaveSettings(ctx context.Context, defaults map[string]LinearDefaults, mapping LinearMapping, updatedBy string) (LinearSettings, error) {
	s := LinearSettings{ID: true, Defaults: defaults, Mapping: mapping, UpdatedBy: updatedBy}
	_, err := r.db.NewUpdate().Model(&s).
		Column("defaults", "mapping", "updated_by").
		Set("updated_at = now()").
		Where("ls.id").
		Returning("*").
		Exec(ctx)
	return s, err
}

func (r *linearRepository) PatchConnection(ctx context.Context, patch map[string]any) error {
	set, unset := map[string]any{}, []string{}
	for k, v := range patch {
		if v == nil {
			unset = append(unset, k)
		} else {
			set[k] = v
		}
	}
	raw, err := json.Marshal(set)
	if err != nil {
		return err
	}
	q := r.db.NewUpdate().Model((*LinearSettings)(nil)).Where("ls.id")
	if len(unset) > 0 {
		q = q.Set("connection = (connection || ?::jsonb) - ?::text[]", string(raw), pgdialect.Array(unset))
	} else {
		q = q.Set("connection = connection || ?::jsonb", string(raw))
	}
	_, err = q.Exec(ctx)
	return err
}
