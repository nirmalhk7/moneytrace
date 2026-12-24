CREATE TABLE column_evidence_lookups (
  id UUID PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('returns', 'deliveries')),
  transfer_id TEXT NOT NULL,
  event_id TEXT,
  created_from TIMESTAMPTZ,
  created_to TIMESTAMPTZ,
  key_fingerprint TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'ready' CHECK (state IN ('ready', 'complete', 'uncertain')),
  pages INTEGER NOT NULL DEFAULT 0,
  lease_id UUID,
  lease_until TIMESTAMPTZ,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE column_evidence_lookup_pages (
  run_id UUID NOT NULL REFERENCES column_evidence_lookups(id),
  page_number INTEGER NOT NULL,
  observed JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, page_number)
);
CREATE TABLE column_evidence_lookup_reviews (
  run_id UUID PRIMARY KEY REFERENCES column_evidence_lookups(id),
  transfer_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX column_evidence_lookup_reviews_transfer ON column_evidence_lookup_reviews (transfer_id);
