package linear

import (
	"strconv"
	"time"
)

// State type values Linear uses for a workflow state.
const (
	StateTriage    = "triage"
	StateBacklog   = "backlog"
	StateUnstarted = "unstarted"
	StateStarted   = "started"
	StateCompleted = "completed"
	StateCanceled  = "canceled"
)

type Team struct {
	ID   string `json:"id"`
	Key  string `json:"key"`
	Name string `json:"name"`
}

type Project struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type Label struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
}

type User struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	DisplayName string `json:"displayName"`
}

type Cycle struct {
	ID     string     `json:"id"`
	Number int        `json:"number"`
	Name   string     `json:"name"`
	EndsAt *time.Time `json:"endsAt"`
}

// Label reads a cycle as its name, or "Cycle <n>" when it has none.
func (c Cycle) Label() string {
	if c.Name != "" {
		return c.Name
	}
	if c.Number > 0 {
		return "Cycle " + strconv.Itoa(c.Number)
	}
	return ""
}

type State struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Type string `json:"type"`
}

type IssueRef struct {
	ID         string `json:"id"`
	Identifier string `json:"identifier"`
}

// Issue is the part of a Linear issue Harbor tracks.
type Issue struct {
	ID          string    `json:"id"`
	Identifier  string    `json:"identifier"`
	Title       string    `json:"title"`
	URL         string    `json:"url"`
	Priority    int       `json:"priority"` // 0 none, 1 urgent, 2 high, 3 medium, 4 low
	UpdatedAt   time.Time `json:"updatedAt"`
	State       State     `json:"state"`
	Team        Team      `json:"team"`
	Assignee    *User     `json:"assignee"`
	Project     *Project  `json:"project"`
	Cycle       *Cycle    `json:"cycle"`
	DuplicateOf *IssueRef `json:"duplicateOf"`
}

// CreateIssueInput is what Harbor fills in when it creates an issue.
type CreateIssueInput struct {
	// ID is chosen by Harbor, so a create whose answer was lost can be found
	// instead of sent again.
	ID          string   `json:"id,omitempty"`
	Title       string   `json:"title"`
	Description string   `json:"description,omitempty"`
	TeamID      string   `json:"teamId"`
	ProjectID   string   `json:"projectId,omitempty"`
	Priority    int      `json:"priority,omitempty"`
	AssigneeID  string   `json:"assigneeId,omitempty"`
	CycleID     string   `json:"cycleId,omitempty"`
	LabelIDs    []string `json:"labelIds,omitempty"`
	// CreateAsUser and DisplayIconURL show the issue as "<name> (via <app>)".
	CreateAsUser   string `json:"createAsUser,omitempty"`
	DisplayIconURL string `json:"displayIconUrl,omitempty"`
}

// Attachment is the link-back card on an issue. Linear keys it on (issue,
// url), so sending it again updates the card.
type Attachment struct {
	IssueID  string `json:"issueId"`
	URL      string `json:"url"`
	Title    string `json:"title"`
	Subtitle string `json:"subtitle,omitempty"`
	IconURL  string `json:"iconUrl,omitempty"`
}
