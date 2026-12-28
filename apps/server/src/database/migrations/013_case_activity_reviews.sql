CREATE TABLE case_activity_reviews (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  fixture TEXT NOT NULL,
  snapshot JSONB NOT NULL,
  PRIMARY KEY (source, external_id, id),
  UNIQUE (source, external_id, fixture),
  FOREIGN KEY (source, external_id) REFERENCES external_obligations(source, external_id)
);

CREATE TRIGGER case_activity_reviews_immutable
  BEFORE UPDATE OR DELETE ON case_activity_reviews
  FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

ALTER TABLE case_dispositions
  ADD COLUMN activity_revision_id BIGINT,
  ADD COLUMN deduplicate BOOLEAN NOT NULL DEFAULT false,
  ADD FOREIGN KEY (source, external_id, activity_revision_id)
    REFERENCES case_activity_reviews(source, external_id, id);

ALTER TABLE case_dispositions ALTER COLUMN deduplicate SET DEFAULT true;

-- Keep duplicate history created before this migration.
CREATE UNIQUE INDEX case_dispositions_retry
  ON case_dispositions (source, external_id, COALESCE(activity_revision_id, 0), decision, note)
  WHERE deduplicate;
