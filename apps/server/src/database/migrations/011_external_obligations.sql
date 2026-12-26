CREATE TABLE external_obligations (
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  bank_account_id TEXT NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (currency = 'USD'),
  beneficiary_reference TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (source, external_id)
);

CREATE TRIGGER external_obligations_immutable
  BEFORE UPDATE OR DELETE ON external_obligations
  FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();
