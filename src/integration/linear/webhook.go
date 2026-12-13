package linear

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// Webhook model types and actions Harbor acts on.
const (
	WebhookIssue    = "Issue"
	WebhookOAuthApp = "OAuthApp"

	ActionCreate  = "create"
	ActionUpdate  = "update"
	ActionRemove  = "remove"
	ActionRevoked = "revoked"
)

// MaxWebhookSkew is how far webhookTimestamp may be from now.
const MaxWebhookSkew = 60 * time.Second

var (
	ErrBadSignature = errors.New("linear webhook: bad signature")
	ErrStale        = errors.New("linear webhook: stale timestamp")
)

// Webhook is one delivery, as much of it as Harbor reads.
type Webhook struct {
	Action string `json:"action"`
	Type   string `json:"type"`
	Data   struct {
		ID         string `json:"id"`
		Identifier string `json:"identifier"`
	} `json:"data"`
	Actor *struct {
		Name string `json:"name"`
	} `json:"actor"`
	// WebhookTimestamp is the send time in Unix milliseconds.
	WebhookTimestamp int64 `json:"webhookTimestamp"`
}

// ActorName is who made the change, when Linear says.
func (w Webhook) ActorName() string {
	if w.Actor == nil {
		return ""
	}
	return w.Actor.Name
}

// ParseWebhook checks Linear-Signature (hex HMAC-SHA256 of the raw body with
// the webhook secret, compared in constant time) and that the delivery was
// sent within MaxWebhookSkew of now, then decodes it.
func ParseWebhook(secret string, body []byte, signature string, now time.Time) (Webhook, error) {
	if !hmac.Equal([]byte(strings.ToLower(strings.TrimSpace(signature))), []byte(Sign(secret, body))) {
		return Webhook{}, ErrBadSignature
	}
	var w Webhook
	if err := json.Unmarshal(body, &w); err != nil {
		return Webhook{}, err
	}
	sent := time.UnixMilli(w.WebhookTimestamp)
	if d := now.Sub(sent); d > MaxWebhookSkew || d < -MaxWebhookSkew {
		return Webhook{}, ErrStale
	}
	return w, nil
}

// Sign is the signature Linear sends for body, for tests and tools.
func Sign(secret string, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)
	return hex.EncodeToString(mac.Sum(nil))
}
