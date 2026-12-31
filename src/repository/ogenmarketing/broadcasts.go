package ogenmarketing

import (
	"context"
	"time"

	emailv1 "github.com/ogen-app/harbor/gen/email/v1"
	"github.com/ogen-app/harbor/src/repository/ogenemail"
)

const (
	// MaxImageBytes is the largest image UploadEmailImage takes.
	MaxImageBytes = 5 << 20
	// uploadTimeout covers storing an image and scaling it down.
	uploadTimeout = 30 * time.Second
	// MaxTestEmails is how many addresses one test send goes to.
	MaxTestEmails = 5
)

// ── Broadcasts ───────────────────────────────────────────────────────────────

// ListBroadcasts returns one page of broadcasts, newest first, each with its
// send totals and without its content. status narrows to those statuses;
// query matches the name or subject.
func (c *Client) ListBroadcasts(ctx context.Context, status []string, query string, pageSize int32, pageToken string) (BroadcastPage, error) {
	if c == nil {
		return BroadcastPage{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ListBroadcasts(ctx, &emailv1.ListBroadcastsRequest{Status: status, Query: query, PageSize: pageSize, PageToken: pageToken})
	if err != nil {
		return BroadcastPage{}, err
	}
	items := make([]Broadcast, 0, len(resp.GetBroadcasts()))
	for _, b := range resp.GetBroadcasts() {
		items = append(items, broadcastFromProto(b, false))
	}
	return BroadcastPage{Items: items, NextPageToken: resp.GetNextPageToken()}, nil
}

// GetBroadcast returns one broadcast with its content.
func (c *Client) GetBroadcast(ctx context.Context, id string) (Broadcast, error) {
	if c == nil {
		return Broadcast{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.GetBroadcast(ctx, &emailv1.GetBroadcastRequest{Id: id})
	if err != nil {
		return Broadcast{}, err
	}
	return broadcastFromProto(resp.GetBroadcast(), true), nil
}

// CreateBroadcast starts a draft. The content isn't validated until it is
// previewed, tested or scheduled.
func (c *Client) CreateBroadcast(ctx context.Context, in BroadcastInput, actor string) (Broadcast, error) {
	if c == nil {
		return Broadcast{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.CreateBroadcast(ctx, &emailv1.CreateBroadcastRequest{
		Name: in.Name, Label: in.Label, Subject: in.Subject, PreviewText: in.PreviewText, FromName: in.FromName,
		ReplyTo: in.ReplyTo, Topic: in.Topic, AudienceId: in.AudienceID, ContentJson: documentString(in.Content),
		ActorEmail: actor,
	})
	if err != nil {
		return Broadcast{}, err
	}
	return broadcastFromProto(resp.GetBroadcast(), true), nil
}

// UpdateBroadcast replaces every editable field of a draft. Any other status
// answers FailedPrecondition.
func (c *Client) UpdateBroadcast(ctx context.Context, id string, in BroadcastInput, actor string) (Broadcast, error) {
	if c == nil {
		return Broadcast{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.UpdateBroadcast(ctx, &emailv1.UpdateBroadcastRequest{
		Id: id, Name: in.Name, Label: in.Label, Subject: in.Subject, PreviewText: in.PreviewText, FromName: in.FromName,
		ReplyTo: in.ReplyTo, Topic: in.Topic, AudienceId: in.AudienceID, ContentJson: documentString(in.Content),
		ActorEmail: actor,
	})
	if err != nil {
		return Broadcast{}, err
	}
	return broadcastFromProto(resp.GetBroadcast(), true), nil
}

// DeleteBroadcast deletes a draft.
func (c *Client) DeleteBroadcast(ctx context.Context, id, actor string) error {
	if c == nil {
		return ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	_, err := c.rpc.DeleteBroadcast(ctx, &emailv1.DeleteBroadcastRequest{Id: id, ActorEmail: actor})
	return err
}

// RenderBroadcastPreview renders a broadcast as one contact gets it, with the
// renderer the real send uses. An invalid document is InvalidArgument naming
// the block.
func (c *Client) RenderBroadcastPreview(ctx context.Context, in PreviewInput) (RenderedEmail, error) {
	if c == nil {
		return RenderedEmail{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	req := &emailv1.RenderBroadcastPreviewRequest{
		Id: in.ID, Topic: in.Topic, PreviewText: in.PreviewText, Subject: in.Subject, ContactId: in.ContactID,
	}
	if in.Content != nil {
		req.ContentJson = new(documentString(in.Content))
	}
	resp, err := c.rpc.RenderBroadcastPreview(ctx, req)
	if err != nil {
		return RenderedEmail{}, err
	}
	return RenderedEmail{Subject: resp.GetSubject(), HTML: resp.GetHtml(), Text: resp.GetText(), SizeBytes: resp.GetSizeBytes()}, nil
}

// ReviewBroadcast runs the checks ScheduleBroadcast runs and counts who the
// audience reaches.
func (c *Client) ReviewBroadcast(ctx context.Context, id string) (BroadcastReview, error) {
	if c == nil {
		return BroadcastReview{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ReviewBroadcast(ctx, &emailv1.ReviewBroadcastRequest{Id: id})
	if err != nil {
		return BroadcastReview{}, err
	}
	r := resp.GetReach()
	return BroadcastReview{
		Checks: checksFromProto(resp.GetChecks()),
		Reach: BroadcastReach{
			Total: r.GetTotal(), Reachable: r.GetReachable(), Suppressed: r.GetSuppressed(),
			Unconfirmed: r.GetUnconfirmed(), TopicOff: r.GetTopicOff(),
		},
		SizeBytes: resp.GetSizeBytes(),
	}, nil
}

// SendBroadcastTest queues the saved broadcast to up to five addresses. Test
// sends never count in the report.
func (c *Client) SendBroadcastTest(ctx context.Context, id string, emails []string, contactID, actor string) (int32, error) {
	if c == nil {
		return 0, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.SendBroadcastTest(ctx, &emailv1.SendBroadcastTestRequest{Id: id, Emails: emails, ContactId: contactID, ActorEmail: actor})
	if err != nil {
		return 0, err
	}
	return resp.GetQueued(), nil
}

// ScheduleBroadcast schedules a draft for sendAt, or now when it is nil. A
// failed check answers FailedPrecondition naming it.
func (c *Client) ScheduleBroadcast(ctx context.Context, id string, sendAt *time.Time, actor string) (ScheduleResult, error) {
	if c == nil {
		return ScheduleResult{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ScheduleBroadcast(ctx, &emailv1.ScheduleBroadcastRequest{Id: id, SendAt: timestampOrNil(sendAt), ActorEmail: actor})
	if err != nil {
		return ScheduleResult{}, err
	}
	return ScheduleResult{Broadcast: broadcastFromProto(resp.GetBroadcast(), true), Checks: checksFromProto(resp.GetChecks())}, nil
}

// CancelBroadcast returns a scheduled broadcast to draft before it starts.
func (c *Client) CancelBroadcast(ctx context.Context, id, actor string) (Broadcast, error) {
	if c == nil {
		return Broadcast{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.CancelBroadcast(ctx, &emailv1.CancelBroadcastRequest{Id: id, ActorEmail: actor})
	if err != nil {
		return Broadcast{}, err
	}
	return broadcastFromProto(resp.GetBroadcast(), true), nil
}

// StopBroadcast stops a scheduled or sending broadcast; people who already
// got it keep it.
func (c *Client) StopBroadcast(ctx context.Context, id, actor string) (Broadcast, error) {
	if c == nil {
		return Broadcast{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.StopBroadcast(ctx, &emailv1.StopBroadcastRequest{Id: id, ActorEmail: actor})
	if err != nil {
		return Broadcast{}, err
	}
	return broadcastFromProto(resp.GetBroadcast(), true), nil
}

// GetBroadcastReport is what a started broadcast did. Test sends are not
// counted.
func (c *Client) GetBroadcastReport(ctx context.Context, id string) (BroadcastReport, error) {
	if c == nil {
		return BroadcastReport{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.GetBroadcastReport(ctx, &emailv1.GetBroadcastReportRequest{Id: id})
	if err != nil {
		return BroadcastReport{}, err
	}
	return reportFromProto(resp), nil
}

// ListBroadcastRecipients returns one page of a broadcast's emails, newest
// first.
func (c *Client) ListBroadcastRecipients(ctx context.Context, id string, status []string, query string, pageSize int32, pageToken string) (RecipientPage, error) {
	if c == nil {
		return RecipientPage{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ListBroadcastRecipients(ctx, &emailv1.ListBroadcastRecipientsRequest{
		Id: id, Status: status, Query: query, PageSize: pageSize, PageToken: pageToken,
	})
	if err != nil {
		return RecipientPage{}, err
	}
	items := make([]Recipient, 0, len(resp.GetRecipients()))
	for _, r := range resp.GetRecipients() {
		items = append(items, Recipient{
			EmailSummary: ogenemail.SummaryFromProto(r.GetEmail()),
			ContactID:    r.GetContactId(),
			ContactName:  r.GetContactName(),
		})
	}
	return RecipientPage{Items: items, NextPageToken: resp.GetNextPageToken()}, nil
}

// ── Sent log ─────────────────────────────────────────────────────────────────

// ListSentEmails returns one page of marketing email across every workspace,
// newest first.
func (c *Client) ListSentEmails(ctx context.Context, f SentFilter, pageSize int32, pageToken string) (SentPage, error) {
	if c == nil {
		return SentPage{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ListSentEmails(ctx, &emailv1.ListSentEmailsRequest{
		Source: f.Source, BroadcastId: f.BroadcastID, Topic: f.Topic, Status: f.Status,
		From: timestampOrNil(f.From), To: timestampOrNil(f.To), Recipient: f.Recipient,
		PageSize: pageSize, PageToken: pageToken,
	})
	if err != nil {
		return SentPage{}, err
	}
	items := make([]SentEmail, 0, len(resp.GetEmails()))
	for _, e := range resp.GetEmails() {
		items = append(items, sentEmailFromProto(e))
	}
	return SentPage{Items: items, NextPageToken: resp.GetNextPageToken()}, nil
}

// GetSentEmail returns one Sent log email with its body and timeline.
func (c *Client) GetSentEmail(ctx context.Context, id string) (ogenemail.EmailDetail, error) {
	if c == nil {
		return ogenemail.EmailDetail{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.GetSentEmail(ctx, &emailv1.GetSentEmailRequest{EmailId: id})
	if err != nil {
		return ogenemail.EmailDetail{}, err
	}
	return ogenemail.DetailFromProto(resp.GetEmail()), nil
}

// ── Images, saved blocks and releases ────────────────────────────────────────

// UploadEmailImage stores a PNG, JPG or GIF of up to 5 MB on the public image
// host and adds it to the library. The same bytes return the stored image.
func (c *Client) UploadEmailImage(ctx context.Context, data []byte, filename, alt, actor string) (EmailImage, error) {
	if c == nil {
		return EmailImage{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, uploadTimeout)
	defer cancel()

	resp, err := c.rpc.UploadEmailImage(ctx, &emailv1.UploadEmailImageRequest{Data: data, Filename: filename, Alt: alt, ActorEmail: actor})
	if err != nil {
		return EmailImage{}, err
	}
	return imageFromProto(resp.GetImage()), nil
}

// ListEmailImages returns one page of the library, newest first.
func (c *Client) ListEmailImages(ctx context.Context, pageSize int32, pageToken string) (ImagePage, error) {
	if c == nil {
		return ImagePage{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ListEmailImages(ctx, &emailv1.ListEmailImagesRequest{PageSize: pageSize, PageToken: pageToken})
	if err != nil {
		return ImagePage{}, err
	}
	items := make([]EmailImage, 0, len(resp.GetImages()))
	for _, i := range resp.GetImages() {
		items = append(items, imageFromProto(i))
	}
	return ImagePage{Items: items, NextPageToken: resp.GetNextPageToken()}, nil
}

// ListSavedBlocks returns every saved block.
func (c *Client) ListSavedBlocks(ctx context.Context) ([]SavedBlock, error) {
	if c == nil {
		return nil, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ListSavedBlocks(ctx, &emailv1.ListSavedBlocksRequest{})
	if err != nil {
		return nil, err
	}
	out := make([]SavedBlock, 0, len(resp.GetBlocks()))
	for _, b := range resp.GetBlocks() {
		out = append(out, savedBlockFromProto(b))
	}
	return out, nil
}

// CreateSavedBlock saves a group of blocks; Ogen validates them.
func (c *Client) CreateSavedBlock(ctx context.Context, in SavedBlockInput, actor string) (SavedBlock, error) {
	if c == nil {
		return SavedBlock{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.CreateSavedBlock(ctx, &emailv1.CreateSavedBlockRequest{
		Name: in.Name, Description: in.Description, BlocksJson: documentString(in.Blocks), ActorEmail: actor,
	})
	if err != nil {
		return SavedBlock{}, err
	}
	return savedBlockFromProto(resp.GetBlock()), nil
}

// UpdateSavedBlock replaces a saved block's name, description and blocks.
// Emails that already hold a copy don't change.
func (c *Client) UpdateSavedBlock(ctx context.Context, id string, in SavedBlockInput, actor string) (SavedBlock, error) {
	if c == nil {
		return SavedBlock{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.UpdateSavedBlock(ctx, &emailv1.UpdateSavedBlockRequest{
		Id: id, Name: in.Name, Description: in.Description, BlocksJson: documentString(in.Blocks), ActorEmail: actor,
	})
	if err != nil {
		return SavedBlock{}, err
	}
	return savedBlockFromProto(resp.GetBlock()), nil
}

// DeleteSavedBlock removes a saved block.
func (c *Client) DeleteSavedBlock(ctx context.Context, id, actor string) error {
	if c == nil {
		return ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	_, err := c.rpc.DeleteSavedBlock(ctx, &emailv1.DeleteSavedBlockRequest{Id: id, ActorEmail: actor})
	return err
}

// ListReleases returns the published releases of the website changelog,
// newest first.
func (c *Client) ListReleases(ctx context.Context) ([]Release, error) {
	if c == nil {
		return nil, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.ListReleases(ctx, &emailv1.ListReleasesRequest{})
	if err != nil {
		return nil, err
	}
	out := make([]Release, 0, len(resp.GetReleases()))
	for _, r := range resp.GetReleases() {
		out = append(out, releaseFromProto(r))
	}
	return out, nil
}

// CreateBroadcastFromRelease builds a draft from a published release.
// NotFound when no such release is published.
func (c *Client) CreateBroadcastFromRelease(ctx context.Context, in FromReleaseInput, actor string) (Broadcast, error) {
	if c == nil {
		return Broadcast{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.rpc.CreateBroadcastFromRelease(ctx, &emailv1.CreateBroadcastFromReleaseRequest{
		Number: in.Number, AudienceId: in.AudienceID, Topic: in.Topic, ActorEmail: actor,
	})
	if err != nil {
		return Broadcast{}, err
	}
	return broadcastFromProto(resp.GetBroadcast(), true), nil
}
