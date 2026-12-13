// Package linear is Harbor's client for Linear's GraphQL API, the first
// outbound HTTP integration Harbor has. It authenticates as the Ogen Harbor
// app with a client_credentials token (no user login, no refresh token),
// retries transient failures, and is nil when unconfigured so callers degrade
// softly, like the Ogen gRPC clients.
package linear

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/ogen-app/harbor/src/logging"
)

const (
	defaultAPIURL   = "https://api.linear.app/graphql"
	defaultTokenURL = "https://api.linear.app/oauth/token"
	callTimeout     = 10 * time.Second
	// A token is re-minted when less than this is left of it.
	tokenMargin = 24 * time.Hour
	maxRetries  = 2
)

// ErrNotConfigured is returned by every method on a nil client.
var ErrNotConfigured = errors.New("linear is not connected")

// Error is a GraphQL error Linear returned; Message is Linear's own words.
type Error struct{ Message string }

func (e *Error) Error() string { return "linear: " + e.Message }

// RateLimitedError is a 429 that outlived the retries.
type RateLimitedError struct{ RetryAfter time.Duration }

func (e *RateLimitedError) Error() string {
	return fmt.Sprintf("linear: rate limited, retry after %s", e.RetryAfter)
}

// Config is what New needs; the URLs default to Linear's and are set in tests.
type Config struct {
	ClientID     string
	ClientSecret string
	APIURL       string
	TokenURL     string
	HTTPClient   *http.Client
}

// Client is safe for concurrent use. Each replica mints and caches its own
// token in memory.
type Client struct {
	cfg  Config
	http *http.Client
	now  func() time.Time

	mu        sync.Mutex
	token     string
	expiresAt time.Time
}

// New returns nil when the client id or secret is missing: Linear isn't
// connected, and every method reports ErrNotConfigured.
func New(cfg Config) *Client {
	if strings.TrimSpace(cfg.ClientID) == "" || strings.TrimSpace(cfg.ClientSecret) == "" {
		return nil
	}
	if cfg.APIURL == "" {
		cfg.APIURL = defaultAPIURL
	}
	if cfg.TokenURL == "" {
		cfg.TokenURL = defaultTokenURL
	}
	hc := cfg.HTTPClient
	if hc == nil {
		hc = &http.Client{Timeout: callTimeout}
	}
	return &Client{cfg: cfg, http: hc, now: time.Now}
}

// DropToken forgets the cached token, so the next call mints a new one
// (after the app was revoked or reconnected).
func (c *Client) DropToken() {
	if c == nil {
		return
	}
	c.mu.Lock()
	c.token, c.expiresAt = "", time.Time{}
	c.mu.Unlock()
}

// accessToken returns the cached token, minting one when it's missing or
// close to expiry.
func (c *Client) accessToken(ctx context.Context) (string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.token != "" && c.now().Add(tokenMargin).Before(c.expiresAt) {
		return c.token, nil
	}
	form := url.Values{
		"grant_type":    {"client_credentials"},
		"client_id":     {c.cfg.ClientID},
		"client_secret": {c.cfg.ClientSecret},
		"scope":         {"read,write"},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.cfg.TokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := c.http.Do(req)
	if err != nil {
		return "", fmt.Errorf("linear: mint token: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("linear: mint token: %s: %s", resp.Status, strings.TrimSpace(string(body)))
	}
	var tok struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int64  `json:"expires_in"`
	}
	if err := json.Unmarshal(body, &tok); err != nil || tok.AccessToken == "" {
		return "", fmt.Errorf("linear: mint token: unreadable response")
	}
	c.token = tok.AccessToken
	c.expiresAt = c.now().Add(time.Duration(tok.ExpiresIn) * time.Second)
	return c.token, nil
}

// do runs one GraphQL operation and decodes data into out. 5xx and network
// errors are retried twice with backoff, a 429 after its Retry-After, and a
// 401 once with a freshly minted token.
func (c *Client) do(ctx context.Context, query string, vars map[string]any, out any) error {
	if c == nil {
		return ErrNotConfigured
	}
	payload, err := json.Marshal(map[string]any{"query": query, "variables": vars})
	if err != nil {
		return err
	}
	reminted := false
	for attempt := 0; ; attempt++ {
		token, err := c.accessToken(ctx)
		if err != nil {
			return err
		}
		status, body, header, err := c.post(ctx, token, payload)
		retryable := err != nil || status >= 500
		switch {
		case status == http.StatusUnauthorized && !reminted:
			c.DropToken()
			reminted = true
			attempt--
			continue
		case status == http.StatusTooManyRequests:
			wait := retryAfter(header)
			if attempt >= maxRetries {
				return &RateLimitedError{RetryAfter: wait}
			}
			if err := sleep(ctx, wait); err != nil {
				return err
			}
			continue
		case retryable:
			if attempt >= maxRetries {
				if err != nil {
					return fmt.Errorf("linear: %w", err)
				}
				return fmt.Errorf("linear: %d from the API", status)
			}
			if err := sleep(ctx, time.Duration(attempt+1)*500*time.Millisecond); err != nil {
				return err
			}
			continue
		}
		if remaining := header.Get("X-RateLimit-Requests-Remaining"); remaining != "" {
			slog.DebugContext(ctx, "linear rate limit", logging.AttrComponent, "linear", "remaining", remaining)
		}
		return decode(status, body, out)
	}
}

func (c *Client) post(ctx context.Context, token string, payload []byte) (int, []byte, http.Header, error) {
	ctx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.cfg.APIURL, bytes.NewReader(payload))
	if err != nil {
		return 0, nil, nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := c.http.Do(req)
	if err != nil {
		return 0, nil, nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	return resp.StatusCode, body, resp.Header, err
}

func decode(status int, body []byte, out any) error {
	var env struct {
		Data   json.RawMessage `json:"data"`
		Errors []struct {
			Message string `json:"message"`
		} `json:"errors"`
	}
	if err := json.Unmarshal(body, &env); err != nil {
		return fmt.Errorf("linear: %d with an unreadable body", status)
	}
	if len(env.Errors) > 0 {
		msgs := make([]string, 0, len(env.Errors))
		for _, e := range env.Errors {
			msgs = append(msgs, e.Message)
		}
		return &Error{Message: strings.Join(msgs, "; ")}
	}
	if status != http.StatusOK {
		return fmt.Errorf("linear: %d from the API", status)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(env.Data, out)
}

func retryAfter(h http.Header) time.Duration {
	if s, err := strconv.Atoi(strings.TrimSpace(h.Get("Retry-After"))); err == nil && s > 0 {
		return min(time.Duration(s)*time.Second, 30*time.Second)
	}
	return time.Second
}

func sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
