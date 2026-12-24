CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 100),
    role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_users_email_lower ON users (LOWER(email));

CREATE TABLE matches (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    team_a TEXT NOT NULL,
    team_b TEXT NOT NULL,
    overs_limit SMALLINT NOT NULL DEFAULT 5 CHECK (overs_limit BETWEEN 1 AND 50),
    status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('upcoming', 'live', 'completed')),
    cycle_number INTEGER NOT NULL DEFAULT 1 CHECK (cycle_number >= 1),
    current_innings SMALLINT NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2)),
    batting_team TEXT NOT NULL,
    bowling_team TEXT NOT NULL,
    target_runs INTEGER NULL,
    result_text TEXT NULL,
    last_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE balls (
    id BIGSERIAL PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    cycle_number INTEGER NOT NULL DEFAULT 1 CHECK (cycle_number >= 1),
    seq INTEGER NOT NULL CHECK (seq >= 1),
    innings SMALLINT NOT NULL CHECK (innings IN (1, 2)),
    over_number SMALLINT NOT NULL CHECK (over_number >= 1),
    ball_in_over SMALLINT NOT NULL CHECK (ball_in_over BETWEEN 0 AND 6),
    batting_team TEXT NOT NULL,
    bowling_team TEXT NOT NULL,
    striker TEXT NOT NULL,
    non_striker TEXT NOT NULL,
    bowler TEXT NOT NULL,
    runs_batter SMALLINT NOT NULL DEFAULT 0 CHECK (runs_batter BETWEEN 0 AND 6),
    runs_extras SMALLINT NOT NULL DEFAULT 0 CHECK (runs_extras BETWEEN 0 AND 5),
    runs_total SMALLINT GENERATED ALWAYS AS (runs_batter + runs_extras) STORED,
    extra_type TEXT NULL CHECK (extra_type IN ('wide', 'noball', 'bye', 'legbye')),
    is_legal BOOLEAN NOT NULL DEFAULT TRUE,
    is_wicket BOOLEAN NOT NULL DEFAULT FALSE,
    wicket_type TEXT NULL CHECK (wicket_type IN ('bowled', 'caught', 'lbw', 'runout', 'stumped')),
    dismissed_batter TEXT NULL,
    commentary TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_balls_match_seq UNIQUE (match_id, seq),
    CONSTRAINT chk_balls_legal_extra CHECK (
        (extra_type IN ('wide', 'noball') AND is_legal = FALSE)
        OR ((extra_type IS NULL OR extra_type IN ('bye', 'legbye')) AND is_legal = TRUE)
    ),
    CONSTRAINT chk_balls_wicket_fields CHECK (
        (is_wicket = FALSE AND wicket_type IS NULL AND dismissed_batter IS NULL)
        OR (is_wicket = TRUE AND wicket_type IS NOT NULL AND dismissed_batter IS NOT NULL)
    )
);

CREATE INDEX idx_balls_match_seq ON balls (match_id, seq ASC);

CREATE INDEX idx_balls_match_cycle_innings_over
    ON balls (match_id, cycle_number, innings, over_number);

CREATE TABLE predictions (
    id BIGSERIAL PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    cycle_number INTEGER NOT NULL DEFAULT 1 CHECK (cycle_number >= 1),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    innings SMALLINT NOT NULL CHECK (innings IN (1, 2)),
    over_number SMALLINT NOT NULL CHECK (over_number >= 1),
    bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
    points_awarded SMALLINT NULL CHECK (points_awarded IN (0, 3, 10)),
    scored_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_predictions_user_over
        UNIQUE (user_id, match_id, cycle_number, innings, over_number)
);

CREATE INDEX idx_predictions_over_scoring
    ON predictions (match_id, cycle_number, innings, over_number)
    WHERE scored_at IS NULL;

CREATE INDEX idx_predictions_leaderboard
    ON predictions (match_id, cycle_number, user_id);

CREATE TABLE chat_messages (
    id BIGSERIAL PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text TEXT NOT NULL CHECK (char_length(trim(text)) BETWEEN 1 AND 500),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_chat_messages_match_recent
    ON chat_messages (match_id, created_at DESC, id DESC);