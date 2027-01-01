package ogenmarketing

import (
	"time"

	emailv1 "github.com/ogen-app/harbor/gen/email/v1"
)

// JourneyWait is how long a step waits after the step before it, or after
// the trigger for the first step.
type JourneyWait struct {
	Days  int32 `json:"days"`
	Hours int32 `json:"hours"`
}

// JourneyWindow limits when a step is sent: "HH:MM" from and to, in UTC.
type JourneyWindow struct {
	From string `json:"from"`
	To   string `json:"to"`
}

// JourneyRule is one skip rule: has_connected_account, has_campaign,
// has_published_post or billing_status_in (which alone takes params).
type JourneyRule struct {
	Rule   string   `json:"rule"`
	Params []string `json:"params"`
}

// JourneyStep is one email of a journey. UID is stable across versions and
// empty for a new step; Window nil sends at any time; Topic empty makes the
// step transactional.
type JourneyStep struct {
	UID         string         `json:"uid"`
	TemplateKey string         `json:"templateKey"`
	Wait        JourneyWait    `json:"wait"`
	Window      *JourneyWindow `json:"window"`
	Skip        []JourneyRule  `json:"skip"`
	Topic       string         `json:"topic"`
}

// JourneyStats counts what a journey, or one step of it, has done.
type JourneyStats struct {
	Waiting int32 `json:"waiting"`
	Sent    int32 `json:"sent"`
	Skipped int32 `json:"skipped"`
	Left    int32 `json:"left"`
	Failed  int32 `json:"failed"`
	Opened  int32 `json:"opened"`
	Clicked int32 `json:"clicked"`
}

// Journey is an automated email sequence. Status is draft, live, paused or
// archived; Trigger is workspace_created; Steps are the current version's.
type Journey struct {
	ID             string        `json:"id"`
	Key            string        `json:"key"`
	Name           string        `json:"name"`
	Description    string        `json:"description"`
	Trigger        string        `json:"trigger"`
	Status         string        `json:"status"`
	CurrentVersion int32         `json:"currentVersion"`
	Steps          []JourneyStep `json:"steps"`
	Stats          JourneyStats  `json:"stats"`
	CreatedAt      time.Time     `json:"createdAt"`
	UpdatedAt      time.Time     `json:"updatedAt"`
	CreatedBy      string        `json:"createdBy"`
}

// JourneyStepStats is one current step's numbers, by uid.
type JourneyStepStats struct {
	UID   string       `json:"uid"`
	Stats JourneyStats `json:"stats"`
}

// JourneyDetail is a journey with a count per step of its current version.
type JourneyDetail struct {
	Journey   Journey            `json:"journey"`
	StepStats []JourneyStepStats `json:"stepStats"`
}

// JourneyInput is a new draft journey.
type JourneyInput struct {
	Key         string `json:"key"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Trigger     string `json:"trigger"`
}

// JourneyVersionInput is the steps of the next version. BaseVersion is the
// version the edit started from: when it's no longer current the save is
// refused. Name empty keeps the name; Description nil keeps it.
type JourneyVersionInput struct {
	Steps       []JourneyStep `json:"steps"`
	BaseVersion *int32        `json:"baseVersion"`
	Name        string        `json:"name"`
	Description *string       `json:"description"`
}

// JourneyVersion is one saved version of a journey's steps.
type JourneyVersion struct {
	Version   int32         `json:"version"`
	CreatedAt time.Time     `json:"createdAt"`
	CreatedBy string        `json:"createdBy"`
	Steps     []JourneyStep `json:"steps"`
}

// JourneyPerson is one person at their latest step. State is waiting, sent,
// skipped, left or failed; At is when a waiting step is due, otherwise when
// the step ran.
type JourneyPerson struct {
	UserID      string    `json:"userId"`
	Email       string    `json:"email"`
	Name        string    `json:"name"`
	TenantID    string    `json:"tenantId"`
	TenantName  string    `json:"tenantName"`
	State       string    `json:"state"`
	StepUID     string    `json:"stepUid"`
	TemplateKey string    `json:"templateKey"`
	At          time.Time `json:"at"`
}

// JourneyPeoplePage is one keyset page of people.
type JourneyPeoplePage struct {
	Items         []JourneyPerson
	NextPageToken string
}

func journeyStatsFromProto(s *emailv1.JourneyStats) JourneyStats {
	return JourneyStats{
		Waiting: s.GetWaiting(),
		Sent:    s.GetSent(),
		Skipped: s.GetSkipped(),
		Left:    s.GetLeft(),
		Failed:  s.GetFailed(),
		Opened:  s.GetOpened(),
		Clicked: s.GetClicked(),
	}
}

func journeyStepsFromProto(in []*emailv1.JourneyStep) []JourneyStep {
	out := make([]JourneyStep, 0, len(in))
	for _, s := range in {
		step := JourneyStep{
			UID:         s.GetUid(),
			TemplateKey: s.GetTemplateKey(),
			Wait:        JourneyWait{Days: s.GetWait().GetDays(), Hours: s.GetWait().GetHours()},
			Skip:        make([]JourneyRule, 0, len(s.GetSkip())),
			Topic:       s.GetTopic(),
		}
		if w := s.GetWindow(); w.GetFrom() != "" || w.GetTo() != "" {
			step.Window = &JourneyWindow{From: w.GetFrom(), To: w.GetTo()}
		}
		for _, r := range s.GetSkip() {
			step.Skip = append(step.Skip, JourneyRule{Rule: r.GetRule(), Params: nonNil(r.GetParams())})
		}
		out = append(out, step)
	}
	return out
}

func journeyStepsToProto(in []JourneyStep) []*emailv1.JourneyStep {
	out := make([]*emailv1.JourneyStep, 0, len(in))
	for _, s := range in {
		step := &emailv1.JourneyStep{
			Uid:         s.UID,
			TemplateKey: s.TemplateKey,
			Wait:        &emailv1.JourneyWait{Days: s.Wait.Days, Hours: s.Wait.Hours},
			Topic:       s.Topic,
		}
		if s.Window != nil && (s.Window.From != "" || s.Window.To != "") {
			step.Window = &emailv1.JourneyWindow{From: s.Window.From, To: s.Window.To}
		}
		for _, r := range s.Skip {
			step.Skip = append(step.Skip, &emailv1.JourneyRule{Rule: r.Rule, Params: r.Params})
		}
		out = append(out, step)
	}
	return out
}

func journeyFromProto(j *emailv1.Journey) Journey {
	return Journey{
		ID:             j.GetId(),
		Key:            j.GetKey(),
		Name:           j.GetName(),
		Description:    j.GetDescription(),
		Trigger:        j.GetTrigger(),
		Status:         j.GetStatus(),
		CurrentVersion: j.GetCurrentVersion(),
		Steps:          journeyStepsFromProto(j.GetSteps()),
		Stats:          journeyStatsFromProto(j.GetStats()),
		CreatedAt:      j.GetCreatedAt().AsTime(),
		UpdatedAt:      j.GetUpdatedAt().AsTime(),
		CreatedBy:      j.GetCreatedBy(),
	}
}

func journeyPersonFromProto(p *emailv1.JourneyPerson) JourneyPerson {
	return JourneyPerson{
		UserID:      p.GetUserId(),
		Email:       p.GetEmail(),
		Name:        p.GetName(),
		TenantID:    p.GetTenantId(),
		TenantName:  p.GetTenantName(),
		State:       p.GetState(),
		StepUID:     p.GetStepUid(),
		TemplateKey: p.GetTemplateKey(),
		At:          p.GetAt().AsTime(),
	}
}
