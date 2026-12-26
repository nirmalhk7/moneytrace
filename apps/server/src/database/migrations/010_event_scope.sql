-- Existing evidence has unknown provenance and remains ineligible for automatic replay.
ALTER TABLE column_event_inbox ADD COLUMN key_fingerprint TEXT;
