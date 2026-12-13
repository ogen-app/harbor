// Package linearsync connects the feedback inbox to Linear: it creates issues
// and links feedback to them, follows each linked issue through Linear's
// webhook and a reconcile job, and moves the feedback, or suggests a move, by
// the mapping in the Linear settings.
//
// Which feedback is linked to which issue lives only in Ogen (written with
// SetIssueLinks); each item's status and tester are read from Ogen when
// needed. Harbor stores what it learns from Linear: the issues, their history
// and the settings.
package linearsync

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/ogen-app/harbor/src/integration/linear"
	"github.com/ogen-app/harbor/src/repository/harbor"
	"github.com/ogen-app/harbor/src/repository/ogenfeedback"
)

// LinearAPI is the Linear client; *linear.Client implements it.
type LinearAPI interface {
	Organization(ctx context.Context) (string, error)
	Teams(ctx context.Context) ([]linear.Team, error)
	Projects(ctx context.Context, teamID string) ([]linear.Project, error)
	Labels(ctx context.Context, teamID string) ([]linear.Label, error)
	Users(ctx context.Context) ([]linear.User, error)
	Cycles(ctx context.Context, teamID string) ([]linear.Cycle, error)
	SearchIssues(ctx context.Context, term string, f linear.SearchFilter) ([]linear.Issue, error)
	Issue(ctx context.Context, idOrKey string) (linear.Issue, error)
	IssuesByIDs(ctx context.Context, ids []string) ([]linear.Issue, error)
	CreateIssue(ctx context.Context, in linear.CreateIssueInput) (linear.Issue, error)
	UpsertAttachment(ctx context.Context, a linear.Attachment) error
	DropToken()
}

// Feedback is the part of Ogen's FeedbackAdminService this package uses;
// *ogenfeedback.Client implements it.
type Feedback interface {
	List(ctx context.Context, f ogenfeedback.Filter, sort string, pageSize int32, pageToken string) (ogenfeedback.ListResult, error)
	Get(ctx context.Context, id string, number int64) (ogenfeedback.Detail, error)
	SetStatus(ctx context.Context, ids []string, status, reason, message string, silent bool, a ogenfeedback.Actor) (ogenfeedback.BulkResult, error)
	SetIssueLinks(ctx context.Context, ids []string, links []ogenfeedback.IssueLink, mode ogenfeedback.LinkMode, a ogenfeedback.Actor) (ogenfeedback.BulkResult, error)
}

// ErrNotConnected is returned by writes while Linear isn't connected: no
// credentials, the app was revoked, or an admin disconnected it.
var ErrNotConnected = errors.New("linear_not_connected")

// ValidationError is a request Harbor refuses before calling anyone.
type ValidationError struct{ Message string }

func (e *ValidationError) Error() string { return e.Message }

func invalid(format string, a ...any) error {
	return &ValidationError{Message: fmt.Sprintf(format, a...)}
}

// Admin is the signed-in admin a write is made by.
type Admin struct {
	Email   string
	Name    string
	Picture string
}

func (a Admin) actor() ogenfeedback.Actor {
	return ogenfeedback.Actor{Kind: "admin", Email: a.Email, Name: a.Name}
}

// linearActor is who Ogen records for moves and links Linear caused.
var linearActor = ogenfeedback.Actor{Kind: "linear", Name: "Linear"}

// Service is safe for concurrent use.
type Service struct {
	api       LinearAPI // nil when Linear isn't configured
	fb        Feedback
	repo      harbor.LinearRepository
	publicURL string
	now       func() time.Time
	cache     *ttlCache
}

// New builds the service. api is nil when Linear isn't configured.
func New(api *linear.Client, fb *ogenfeedback.Client, repo harbor.LinearRepository, publicURL string) *Service {
	var a LinearAPI
	if api != nil {
		a = api
	}
	var f Feedback = unavailable{}
	if fb != nil {
		f = fb
	}
	return newService(a, f, repo, publicURL)
}

// unavailable stands in for an unconfigured Ogen client: every call reports
// it unavailable, as the client's own nil methods do.
type unavailable struct{}

func (unavailable) List(context.Context, ogenfeedback.Filter, string, int32, string) (ogenfeedback.ListResult, error) {
	return ogenfeedback.ListResult{}, ogenfeedback.ErrUnavailable
}

func (unavailable) Get(context.Context, string, int64) (ogenfeedback.Detail, error) {
	return ogenfeedback.Detail{}, ogenfeedback.ErrUnavailable
}

func (unavailable) SetStatus(context.Context, []string, string, string, string, bool, ogenfeedback.Actor) (ogenfeedback.BulkResult, error) {
	return ogenfeedback.BulkResult{}, ogenfeedback.ErrUnavailable
}

func (unavailable) SetIssueLinks(context.Context, []string, []ogenfeedback.IssueLink, ogenfeedback.LinkMode, ogenfeedback.Actor) (ogenfeedback.BulkResult, error) {
	return ogenfeedback.BulkResult{}, ogenfeedback.ErrUnavailable
}

func newService(api LinearAPI, fb Feedback, repo harbor.LinearRepository, publicURL string) *Service {
	return &Service{
		api: api, fb: fb, repo: repo, publicURL: strings.TrimRight(publicURL, "/"),
		now: time.Now, cache: &ttlCache{ttl: 5 * time.Minute, entries: map[string]cacheEntry{}},
	}
}

// Status is the connection as the settings and the UI see it.
type Status struct {
	Configured       bool       `json:"configured"`
	Connected        bool       `json:"connected"`
	Workspace        string     `json:"workspace"`
	LastWebhookAt    *time.Time `json:"lastWebhookAt"`
	LastReconcileAt  *time.Time `json:"lastReconcileAt"`
	ReconcileIssues  int        `json:"reconcileIssues"`
	ReconcileChanges int        `json:"reconcileChanges"`
	RevokedAt        *time.Time `json:"revokedAt"`
	DisconnectedAt   *time.Time `json:"disconnectedAt"`
	Error            string     `json:"error,omitempty"`
}

// connected reports whether Linear calls may be made, with the settings it
// read.
func (s *Service) connected(ctx context.Context) (bool, harbor.LinearSettings, error) {
	st, err := s.repo.Settings(ctx)
	if err != nil {
		return false, st, err
	}
	c := st.Connection
	return s.api != nil && c.RevokedAt == nil && c.DisconnectedAt == nil, st, nil
}

// Status reads the connection. The first time it's connected, it learns the
// workspace's name from Linear, which also proves the credentials work.
func (s *Service) Status(ctx context.Context) (Status, error) {
	ok, st, err := s.connected(ctx)
	if err != nil {
		return Status{}, err
	}
	c := st.Connection
	out := Status{
		Configured: s.api != nil, Connected: ok, Workspace: c.WorkspaceName,
		LastWebhookAt: c.LastWebhookAt, LastReconcileAt: c.LastReconcileAt,
		ReconcileIssues: c.ReconcileIssues, ReconcileChanges: c.ReconcileChanges,
		RevokedAt: c.RevokedAt, DisconnectedAt: c.DisconnectedAt,
	}
	if ok && c.WorkspaceName == "" {
		name, err := s.api.Organization(ctx)
		if err != nil {
			out.Connected = false
			out.Error = err.Error()
			return out, nil
		}
		out.Workspace = name
		_ = s.repo.PatchConnection(ctx, map[string]any{"workspaceName": name})
	}
	return out, nil
}

// Disconnect stops using Linear until an admin connects it again: writes are
// refused and the reconcile job idles. The webhook still records revocation.
func (s *Service) Disconnect(ctx context.Context) error {
	if s.api != nil {
		s.api.DropToken()
	}
	return s.repo.PatchConnection(ctx, map[string]any{"disconnectedAt": s.now().UTC()})
}

// Connect clears a disconnect or a revocation and checks the credentials by
// reading the workspace.
func (s *Service) Connect(ctx context.Context) (Status, error) {
	if s.api == nil {
		return Status{}, ErrNotConnected
	}
	s.api.DropToken()
	name, err := s.api.Organization(ctx)
	if err != nil {
		return Status{}, err
	}
	if err := s.repo.PatchConnection(ctx, map[string]any{"revokedAt": nil, "disconnectedAt": nil, "workspaceName": name}); err != nil {
		return Status{}, err
	}
	s.cache.clear()
	return s.Status(ctx)
}

// Settings reads the Linear settings.
func (s *Service) Settings(ctx context.Context) (harbor.LinearSettings, error) {
	st, err := s.repo.Settings(ctx)
	st.Mapping = normalizeMapping(st.Mapping)
	return st, err
}

// SaveSettings replaces the defaults and the mapping.
func (s *Service) SaveSettings(ctx context.Context, defaults map[string]harbor.LinearDefaults, m harbor.LinearMapping, a Admin) (harbor.LinearSettings, error) {
	for _, mode := range []string{m.Unstarted, m.Started} {
		if mode != ModeAuto && mode != ModeSuggest {
			return harbor.LinearSettings{}, invalid("mapping modes must be auto or suggest")
		}
	}
	clean := map[string]harbor.LinearDefaults{}
	for typ, d := range defaults {
		if typ != "bug" && typ != "idea" {
			return harbor.LinearSettings{}, invalid("defaults are for bug and idea only")
		}
		if d.TeamID == "" && (d.ProjectID != "" || len(d.LabelIDs) > 0) {
			return harbor.LinearSettings{}, invalid("pick a team for the %s defaults", typ)
		}
		clean[typ] = d
	}
	return s.repo.SaveSettings(ctx, clean, m, a.Email)
}

// Mapping modes.
const (
	ModeAuto    = "auto"
	ModeSuggest = "suggest"
)

func normalizeMapping(m harbor.LinearMapping) harbor.LinearMapping {
	if m.Unstarted != ModeSuggest {
		m.Unstarted = ModeAuto
	}
	if m.Started != ModeSuggest {
		m.Started = ModeAuto
	}
	return m
}

// ── pickers, cached for five minutes ────────────────────────────────────────

func (s *Service) Teams(ctx context.Context) ([]linear.Team, error) {
	return cached(ctx, s, "teams", func(ctx context.Context) ([]linear.Team, error) { return s.api.Teams(ctx) })
}

func (s *Service) Projects(ctx context.Context, teamID string) ([]linear.Project, error) {
	return cached(ctx, s, "projects:"+teamID, func(ctx context.Context) ([]linear.Project, error) { return s.api.Projects(ctx, teamID) })
}

func (s *Service) Labels(ctx context.Context, teamID string) ([]linear.Label, error) {
	return cached(ctx, s, "labels:"+teamID, func(ctx context.Context) ([]linear.Label, error) { return s.api.Labels(ctx, teamID) })
}

func (s *Service) Users(ctx context.Context) ([]linear.User, error) {
	return cached(ctx, s, "users", func(ctx context.Context) ([]linear.User, error) { return s.api.Users(ctx) })
}

func (s *Service) Cycles(ctx context.Context, teamID string) ([]linear.Cycle, error) {
	return cached(ctx, s, "cycles:"+teamID, func(ctx context.Context) ([]linear.Cycle, error) { return s.api.Cycles(ctx, teamID) })
}

// cached reads key from the cache, or loads it while connected.
func cached[T any](ctx context.Context, s *Service, key string, load func(context.Context) ([]T, error)) ([]T, error) {
	// The connection is checked before the cache, so a disconnect shows at
	// once rather than when the cached lists expire.
	ok, _, err := s.connected(ctx)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, ErrNotConnected
	}
	if v, ok := s.cache.get(key, s.now()); ok {
		return v.([]T), nil
	}
	v, err := load(ctx)
	if err != nil {
		return nil, err
	}
	if v == nil {
		v = []T{}
	}
	s.cache.set(key, v, s.now())
	return v, nil
}

type cacheEntry struct {
	value any
	at    time.Time
}

type ttlCache struct {
	mu      sync.Mutex
	ttl     time.Duration
	entries map[string]cacheEntry
}

func (c *ttlCache) get(key string, now time.Time) (any, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.entries[key]
	if !ok || now.Sub(e.at) > c.ttl {
		return nil, false
	}
	return e.value, true
}

func (c *ttlCache) set(key string, v any, now time.Time) {
	c.mu.Lock()
	c.entries[key] = cacheEntry{value: v, at: now}
	c.mu.Unlock()
}

func (c *ttlCache) clear() {
	c.mu.Lock()
	clear(c.entries)
	c.mu.Unlock()
}
