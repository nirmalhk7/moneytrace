-- Existing attempts without a reliable first-send time require manual review.
ALTER TABLE payout_attempts ADD COLUMN first_submission_at TIMESTAMPTZ;
