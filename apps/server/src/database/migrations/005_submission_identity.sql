ALTER TABLE payout_attempts
  ADD COLUMN provider_mode TEXT CHECK (provider_mode IN ('column', 'replay')),
  ADD COLUMN submission_claim_id UUID,
  ADD COLUMN provider_key_fingerprint TEXT;

-- Only evidence that unambiguously identifies the old provider is backfilled.
UPDATE payout_attempts SET provider_mode = CASE
  WHEN provider_request IS NOT NULL THEN 'column'
  WHEN left(provider_transfer_id, 7) = 'replay_' THEN 'replay'
  ELSE NULL
END;

CREATE FUNCTION prevent_provider_mode_change() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.provider_mode IS NOT NULL AND NEW.provider_mode IS DISTINCT FROM OLD.provider_mode THEN
    RAISE EXCEPTION 'Payout provider mode is immutable.';
  END IF;
  IF OLD.provider_key_fingerprint IS NOT NULL AND NEW.provider_key_fingerprint IS DISTINCT FROM OLD.provider_key_fingerprint THEN
    RAISE EXCEPTION 'Payout provider credential identity is immutable.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER payout_attempt_provider_mode_immutable
  BEFORE UPDATE ON payout_attempts
  FOR EACH ROW EXECUTE FUNCTION prevent_provider_mode_change();
