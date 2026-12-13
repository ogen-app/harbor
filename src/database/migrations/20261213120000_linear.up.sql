-- The Linear integration for the feedback inbox. Which feedback is linked to
-- which issue lives in Ogen (feedback_issue_links, written over
-- SetIssueLinks); Harbor keeps what it learns from Linear about those issues.

-- linear_issues is each linked issue as Linear last described it.
CREATE TABLE IF NOT EXISTS linear_issues
(
    issue_id          TEXT        PRIMARY KEY,
    identifier        TEXT        NOT NULL,
    team_id           TEXT        NOT NULL DEFAULT '',
    team_key          TEXT        NOT NULL DEFAULT '',
    title             TEXT        NOT NULL DEFAULT '',
    url               TEXT        NOT NULL DEFAULT '',
    state_id          TEXT        NOT NULL DEFAULT '',
    state_name        TEXT        NOT NULL DEFAULT '',
    state_type        TEXT        NOT NULL DEFAULT '',
    assignee_name     TEXT        NOT NULL DEFAULT '',
    project_id        TEXT        NOT NULL DEFAULT '',
    project_name      TEXT        NOT NULL DEFAULT '',
    priority          INTEGER     NOT NULL DEFAULT 0,
    cycle_name        TEXT        NOT NULL DEFAULT '',
    cycle_ends_at     TIMESTAMPTZ,
    duplicate_of_id   TEXT        NOT NULL DEFAULT '',
    linear_updated_at TIMESTAMPTZ,
    synced_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at        TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_linear_issues_identifier ON linear_issues (identifier);

-- linear_issue_events is the "In Linear" history of an issue: a row per
-- change to its state, assignee, project, team, priority or duplicate.
CREATE TABLE IF NOT EXISTS linear_issue_events
(
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    issue_id   TEXT        NOT NULL,
    field      TEXT        NOT NULL CHECK (field IN ('state', 'assignee', 'project', 'team', 'priority', 'duplicate', 'deleted')),
    from_value TEXT        NOT NULL DEFAULT '',
    to_value   TEXT        NOT NULL DEFAULT '',
    actor_name TEXT        NOT NULL DEFAULT '',
    at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_linear_issue_events_issue ON linear_issue_events (issue_id, at);

-- linear_settings is one row: where new issues go per feedback type, how a
-- linked issue's change moves its feedback, and the connection's health.
--
-- defaults    {"bug": {"teamId", "projectId", "labelIds"}, "idea": {...}}
-- mapping     {"unstarted": "auto"|"suggest", "started": "auto"|"suggest"}
-- connection  {"workspaceName", "lastWebhookAt", "lastReconcileAt",
--              "reconcileIssues", "reconcileChanges", "revokedAt",
--              "disconnectedAt"}
CREATE TABLE IF NOT EXISTS linear_settings
(
    id         BOOLEAN     PRIMARY KEY DEFAULT true CHECK (id),
    defaults   JSONB       NOT NULL DEFAULT '{}',
    mapping    JSONB       NOT NULL DEFAULT '{"unstarted": "auto", "started": "auto"}',
    connection JSONB       NOT NULL DEFAULT '{}',
    updated_by TEXT        NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO linear_settings (id) VALUES (true) ON CONFLICT DO NOTHING;
