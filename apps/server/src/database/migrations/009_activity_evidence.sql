CREATE TABLE column_activity_runs (
 id UUID PRIMARY KEY,
 bank_account_id TEXT NOT NULL,
 transfer_id TEXT NOT NULL,
 key_fingerprint TEXT NOT NULL,
 window_from TIMESTAMPTZ NOT NULL,
 window_to TIMESTAMPTZ NOT NULL,
 cursor TEXT,
 last_time TIMESTAMPTZ,
 status TEXT NOT NULL DEFAULT 'ready' CHECK(status IN ('ready','complete','partial')),
 pages INTEGER NOT NULL DEFAULT 0,
 row_count INTEGER NOT NULL DEFAULT 0,
 lease_id UUID,
 lease_until TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE column_activity_rows (
 run_id UUID NOT NULL REFERENCES column_activity_runs(id),
 activity_id TEXT NOT NULL,
 page_number INTEGER NOT NULL,
 page_position INTEGER NOT NULL,
 settlement_date TIMESTAMPTZ NOT NULL,
 payload JSONB NOT NULL,
 PRIMARY KEY(run_id,activity_id)
);
CREATE INDEX column_activity_rows_page ON column_activity_rows(run_id,page_number);
