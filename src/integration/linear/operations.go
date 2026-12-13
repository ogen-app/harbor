package linear

import (
	"context"
	"errors"
	"slices"
	"strings"
)

// issueFields is the selection every issue read uses.
const issueFields = `id identifier title url priority updatedAt
	state { id name type }
	team { id key name }
	assignee { id name displayName }
	project { id name }
	cycle { id number name endsAt }
	duplicateOf { id identifier }`

// Organization is the Linear workspace the app is installed in.
func (c *Client) Organization(ctx context.Context) (string, error) {
	var out struct {
		Organization struct {
			Name string `json:"name"`
		} `json:"organization"`
	}
	err := c.do(ctx, `query { organization { name } }`, nil, &out)
	return out.Organization.Name, err
}

func (c *Client) Teams(ctx context.Context) ([]Team, error) {
	var out struct {
		Teams struct {
			Nodes []Team `json:"nodes"`
		} `json:"teams"`
	}
	err := c.do(ctx, `query { teams(first: 100) { nodes { id key name } } }`, nil, &out)
	return out.Teams.Nodes, err
}

// Projects lists a team's projects that aren't finished.
func (c *Client) Projects(ctx context.Context, teamID string) ([]Project, error) {
	var out struct {
		Team struct {
			Projects struct {
				Nodes []Project `json:"nodes"`
			} `json:"projects"`
		} `json:"team"`
	}
	err := c.do(ctx, `query($team: String!) { team(id: $team) {
		projects(first: 100, filter: { state: { nin: ["completed", "canceled"] } }) { nodes { id name } } } }`,
		map[string]any{"team": teamID}, &out)
	return out.Team.Projects.Nodes, err
}

func (c *Client) Labels(ctx context.Context, teamID string) ([]Label, error) {
	var out struct {
		Team struct {
			Labels struct {
				Nodes []Label `json:"nodes"`
			} `json:"labels"`
		} `json:"team"`
	}
	err := c.do(ctx, `query($team: String!) { team(id: $team) { labels(first: 250) { nodes { id name color } } } }`,
		map[string]any{"team": teamID}, &out)
	return out.Team.Labels.Nodes, err
}

// Users lists the workspace's active members, for the assignee picker.
func (c *Client) Users(ctx context.Context) ([]User, error) {
	var out struct {
		Users struct {
			Nodes []User `json:"nodes"`
		} `json:"users"`
	}
	err := c.do(ctx, `query { users(first: 250, filter: { active: { eq: true } }) { nodes { id name displayName } } }`, nil, &out)
	return out.Users.Nodes, err
}

// Cycles lists a team's current and upcoming cycles.
func (c *Client) Cycles(ctx context.Context, teamID string) ([]Cycle, error) {
	var out struct {
		Team struct {
			Cycles struct {
				Nodes []Cycle `json:"nodes"`
			} `json:"cycles"`
		} `json:"team"`
	}
	err := c.do(ctx, `query($team: String!) { team(id: $team) {
		cycles(first: 20, filter: { isPast: { eq: false } }) { nodes { id number name endsAt } } } }`,
		map[string]any{"team": teamID}, &out)
	return out.Team.Cycles.Nodes, err
}

// SearchFilter narrows a search: open issues only, and/or some projects.
type SearchFilter struct {
	OpenOnly   bool
	ProjectIDs []string
}

// SearchIssues finds issues by text.
func (c *Client) SearchIssues(ctx context.Context, term string, f SearchFilter) ([]Issue, error) {
	filter := map[string]any{}
	if f.OpenOnly {
		filter["state"] = map[string]any{"type": map[string]any{"nin": []string{StateCompleted, StateCanceled}}}
	}
	if len(f.ProjectIDs) > 0 {
		filter["project"] = map[string]any{"id": map[string]any{"in": f.ProjectIDs}}
	}
	var out struct {
		SearchIssues struct {
			Nodes []Issue `json:"nodes"`
		} `json:"searchIssues"`
	}
	err := c.do(ctx, `query($term: String!, $filter: IssueFilter) {
		searchIssues(term: $term, first: 20, filter: $filter) { nodes { `+issueFields+` } } }`,
		map[string]any{"term": term, "filter": filter}, &out)
	return out.SearchIssues.Nodes, err
}

// ErrIssueNotFound is returned when Linear has no issue by that id or key.
var ErrIssueNotFound = errors.New("linear: issue not found")

// Issue reads one issue by its id or its key (CON-123).
func (c *Client) Issue(ctx context.Context, idOrKey string) (Issue, error) {
	var out struct {
		Issue *Issue `json:"issue"`
	}
	if err := c.do(ctx, `query($id: String!) { issue(id: $id) { `+issueFields+` } }`, map[string]any{"id": idOrKey}, &out); err != nil {
		// Only Linear saying the entity isn't there means the issue is gone;
		// any other error (access, query, outage) is passed on, so a webhook
		// is retried rather than taken as a deletion.
		var le *Error
		if errors.As(err, &le) && strings.Contains(strings.ToLower(le.Message), "not found") {
			return Issue{}, ErrIssueNotFound
		}
		return Issue{}, err
	}
	if out.Issue == nil {
		return Issue{}, ErrIssueNotFound
	}
	return *out.Issue, nil
}

// IssuesByIDs reads issues in batches of 50. An id Linear doesn't return was
// deleted (or is out of the app's reach).
func (c *Client) IssuesByIDs(ctx context.Context, ids []string) ([]Issue, error) {
	var all []Issue
	for batch := range slices.Chunk(ids, 50) {
		var out struct {
			Issues struct {
				Nodes []Issue `json:"nodes"`
			} `json:"issues"`
		}
		err := c.do(ctx, `query($ids: [ID!]) { issues(first: 50, filter: { id: { in: $ids } }) { nodes { `+issueFields+` } } }`,
			map[string]any{"ids": batch}, &out)
		if err != nil {
			return nil, err
		}
		all = append(all, out.Issues.Nodes...)
	}
	return all, nil
}

// CreateIssue creates an issue as the app, shown as CreateAsUser.
func (c *Client) CreateIssue(ctx context.Context, in CreateIssueInput) (Issue, error) {
	var out struct {
		IssueCreate struct {
			Success bool   `json:"success"`
			Issue   *Issue `json:"issue"`
		} `json:"issueCreate"`
	}
	err := c.do(ctx, `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { `+issueFields+` } } }`,
		map[string]any{"input": in}, &out)
	if err != nil {
		// A retried create can fail because an earlier attempt, whose answer
		// was lost, already made the issue under this id: then that's it.
		if in.ID != "" {
			if made, lookErr := c.Issue(ctx, in.ID); lookErr == nil {
				return made, nil
			}
		}
		return Issue{}, err
	}
	if !out.IssueCreate.Success || out.IssueCreate.Issue == nil {
		return Issue{}, &Error{Message: "the issue wasn't created"}
	}
	return *out.IssueCreate.Issue, nil
}

// UpsertAttachment adds the link-back card, or updates the one at that URL.
func (c *Client) UpsertAttachment(ctx context.Context, a Attachment) error {
	var out struct {
		AttachmentCreate struct {
			Success bool `json:"success"`
		} `json:"attachmentCreate"`
	}
	err := c.do(ctx, `mutation($input: AttachmentCreateInput!) { attachmentCreate(input: $input) { success } }`,
		map[string]any{"input": a}, &out)
	if err == nil && !out.AttachmentCreate.Success {
		return &Error{Message: "the link-back card wasn't saved"}
	}
	return err
}
