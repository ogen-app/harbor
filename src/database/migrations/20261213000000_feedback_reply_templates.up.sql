-- Reply templates for the feedback inbox, shared by every admin. The UI fills
-- in {first_name} (the tester's), {display_id} and {workspace} when an admin
-- inserts one; the server stores the text as written.
--
-- position    the order the picker lists them in, lowest first
-- updated_by  the email of the admin who saved it last; '' for the seeds
CREATE TABLE IF NOT EXISTS feedback_reply_templates
(
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    title      TEXT        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 60),
    body       TEXT        NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
    position   INTEGER     NOT NULL DEFAULT 0,
    updated_by TEXT        NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO feedback_reply_templates (title, body, position) VALUES
    ('Thanks, it''s on the list',
     'Hi {first_name}, thanks for sending {display_id}. We''ve added it to our list and will let you know when it moves.', 1),
    ('Fixed, thanks',
     'Hi {first_name}, good news: {display_id} is fixed. Thanks for reporting it, it helped.', 2),
    ('Can''t reproduce',
     'Hi {first_name}, we couldn''t reproduce {display_id} yet. Could you tell us the steps, your browser, and roughly when it happened?', 3),
    ('Works as intended',
     'Hi {first_name}, thanks for {display_id}. This one works as intended, but your note helps us see where it reads as confusing.', 4);
