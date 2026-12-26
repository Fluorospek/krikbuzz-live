CREATE TABLE IF NOT EXISTS innings_summaries (
    id BIGSERIAL PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    cycle_number INTEGER NOT NULL DEFAULT 1 CHECK (cycle_number >= 1),
    innings SMALLINT NOT NULL CHECK (innings IN (1, 2)),
    summary TEXT NOT NULL,
    highlights JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_innings_summary UNIQUE (match_id, cycle_number, innings)
);