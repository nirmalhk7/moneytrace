CREATE TABLE case_evidence_links (
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  report_id TEXT NOT NULL,
  row_number INTEGER NOT NULL,
  snapshot JSONB NOT NULL,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (source, external_id, report_id, row_number),
  FOREIGN KEY (source, external_id) REFERENCES external_obligations(source, external_id),
  FOREIGN KEY (report_id, row_number) REFERENCES settlement_reports(report_id, row_number)
);

CREATE TABLE case_dispositions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('wait', 'escalate')),
  note TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (source, external_id) REFERENCES external_obligations(source, external_id)
);

CREATE TRIGGER case_evidence_links_immutable
  BEFORE UPDATE OR DELETE ON case_evidence_links
  FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();
CREATE TRIGGER case_dispositions_immutable
  BEFORE UPDATE OR DELETE ON case_dispositions
  FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();
