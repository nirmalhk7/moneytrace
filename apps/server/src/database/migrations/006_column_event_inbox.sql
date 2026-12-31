CREATE TABLE column_event_inbox (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  transfer_id TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL,
  raw_payload BYTEA NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('webhook', 'backfill')),
  disposition TEXT NOT NULL CHECK (disposition IN ('received', 'applied', 'observed', 'ignored', 'review')),
  reason TEXT,
  disputed BOOLEAN NOT NULL DEFAULT false,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ
);
CREATE INDEX column_event_inbox_transfer ON column_event_inbox (transfer_id, created_at);
CREATE TABLE column_event_conflicts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES column_event_inbox(event_id),
  transfer_id TEXT,
  payload JSONB NOT NULL,
  raw_payload BYTEA NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX column_event_conflicts_transfer ON column_event_conflicts (transfer_id);

CREATE TABLE column_backfill_runs (
  id UUID PRIMARY KEY,
  transfer_id TEXT NOT NULL,
  created_from TIMESTAMPTZ NOT NULL,
  created_to TIMESTAMPTZ NOT NULL,
  key_fingerprint TEXT NOT NULL,
  cursor TEXT,
  complete BOOLEAN NOT NULL DEFAULT false,
  lease_id UUID,
  lease_until TIMESTAMPTZ,
  pages INTEGER NOT NULL DEFAULT 0,
  event_count INTEGER NOT NULL DEFAULT 0,
  CHECK (created_from <= created_to)
);
CREATE TABLE column_backfill_cursors (
  run_id UUID NOT NULL REFERENCES column_backfill_runs(id),
  cursor TEXT NOT NULL,
  PRIMARY KEY (run_id, cursor)
);
