package ogenmarketing

import (
	"context"

	emailv1 "github.com/ogen-app/harbor/gen/email/v1"
)

// ── Journeys ─────────────────────────────────────────────────────────────────

// ListJourneys returns the journeys newest first, each with its totals.
// Archived ones are left out unless includeArchived.
func (c *Client) ListJourneys(ctx context.Context, includeArchived bool) ([]Journey, error) {
	if c == nil {
		return nil, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ListJourneys(ctx, &emailv1.ListJourneysRequest{IncludeArchived: includeArchived})
	if err != nil {
		return nil, err
	}
	out := make([]Journey, 0, len(resp.GetJourneys()))
	for _, j := range resp.GetJourneys() {
		out = append(out, journeyFromProto(j))
	}
	return out, nil
}

// GetJourney returns a journey's current version with a count per step.
func (c *Client) GetJourney(ctx context.Context, id string) (JourneyDetail, error) {
	if c == nil {
		return JourneyDetail{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.GetJourney(ctx, &emailv1.GetJourneyRequest{Id: id})
	if err != nil {
		return JourneyDetail{}, err
	}
	stats := make([]JourneyStepStats, 0, len(resp.GetStepStats()))
	for _, s := range resp.GetStepStats() {
		stats = append(stats, JourneyStepStats{UID: s.GetUid(), Stats: journeyStatsFromProto(s.GetStats())})
	}
	return JourneyDetail{Journey: journeyFromProto(resp.GetJourney()), StepStats: stats}, nil
}

// CreateJourney makes a draft journey with no versions. AlreadyExists when
// the key is taken.
func (c *Client) CreateJourney(ctx context.Context, in JourneyInput, actor string) (Journey, error) {
	if c == nil {
		return Journey{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.CreateJourney(ctx, &emailv1.CreateJourneyRequest{
		Key: in.Key, Name: in.Name, Description: in.Description, Trigger: in.Trigger, ActorEmail: actor,
	})
	if err != nil {
		return Journey{}, err
	}
	return journeyFromProto(resp.GetJourney()), nil
}

// SaveJourneyVersion saves steps as the next version, which becomes current.
// InvalidArgument names the step at fault; FailedPrecondition means the
// journey changed since the edit started, or is archived.
func (c *Client) SaveJourneyVersion(ctx context.Context, id string, in JourneyVersionInput, actor string) (Journey, error) {
	if c == nil {
		return Journey{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.SaveJourneyVersion(ctx, &emailv1.SaveJourneyVersionRequest{
		Id: id, Steps: journeyStepsToProto(in.Steps), BaseVersion: in.BaseVersion, Name: in.Name,
		Description: in.Description, ActorEmail: actor,
	})
	if err != nil {
		return Journey{}, err
	}
	return journeyFromProto(resp.GetJourney()), nil
}

// SetJourneyStatus makes a journey live, pauses it or archives it.
func (c *Client) SetJourneyStatus(ctx context.Context, id, status, actor string) (Journey, error) {
	if c == nil {
		return Journey{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.SetJourneyStatus(ctx, &emailv1.SetJourneyStatusRequest{Id: id, Status: status, ActorEmail: actor})
	if err != nil {
		return Journey{}, err
	}
	return journeyFromProto(resp.GetJourney()), nil
}

// ListJourneyVersions returns a journey's versions, newest first.
func (c *Client) ListJourneyVersions(ctx context.Context, id string) ([]JourneyVersion, error) {
	if c == nil {
		return nil, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ListJourneyVersions(ctx, &emailv1.ListJourneyVersionsRequest{Id: id})
	if err != nil {
		return nil, err
	}
	out := make([]JourneyVersion, 0, len(resp.GetVersions()))
	for _, v := range resp.GetVersions() {
		out = append(out, JourneyVersion{
			Version:   v.GetVersion(),
			CreatedAt: v.GetCreatedAt().AsTime(),
			CreatedBy: v.GetCreatedBy(),
			Steps:     journeyStepsFromProto(v.GetSteps()),
		})
	}
	return out, nil
}

// ListJourneyPeople returns one page of people at their latest step, latest
// first. state narrows to waiting, sent, skipped, left or failed.
func (c *Client) ListJourneyPeople(ctx context.Context, id, state string, pageSize int32, pageToken string) (JourneyPeoplePage, error) {
	if c == nil {
		return JourneyPeoplePage{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ListJourneyPeople(ctx, &emailv1.ListJourneyPeopleRequest{Id: id, State: state, PageSize: pageSize, PageToken: pageToken})
	if err != nil {
		return JourneyPeoplePage{}, err
	}
	items := make([]JourneyPerson, 0, len(resp.GetPeople()))
	for _, p := range resp.GetPeople() {
		items = append(items, journeyPersonFromProto(p))
	}
	return JourneyPeoplePage{Items: items, NextPageToken: resp.GetNextPageToken()}, nil
}
