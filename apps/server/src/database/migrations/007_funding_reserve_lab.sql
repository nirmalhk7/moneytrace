-- Initial seed journals use deferred balance triggers in the same migration transaction.
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE ledger_entries DROP CONSTRAINT ledger_entries_account_check;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_account_check CHECK (account IN (
  'bank_cash', 'unallocated_customer_funds', 'contractor_payable',
  'money_in_transit', 'fee_revenue', 'bank_pending', 'pending_customer_funds',
  'bank_holding', 'bank_reserve'
));
SET CONSTRAINTS ALL DEFERRED;

CREATE TABLE funding_lab_runs (
  id UUID PRIMARY KEY,
  source TEXT NOT NULL CHECK (source = 'replay'),
  evidence JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER funding_lab_runs_immutable
  BEFORE UPDATE OR DELETE ON funding_lab_runs
  FOR EACH ROW EXECUTE FUNCTION prevent_incident_run_mutation();
