import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";

import { createBalancedJournal } from "@money-trace/domain";
import {
	type ColumnAchTransferRequest,
	ColumnApiError,
	assertSandboxKey,
	createAchTransfer,
} from "../providers/column";
import {
	createPayoutBatch,
	refreshBatchStatus,
	resolvePayoutAttempt,
} from "./store";

interface QueuedAttempt {
	id: string;
	obligation_id: string;
	amount_minor: string;
	idempotency_key: string;
	contractor_name: string;
	column_counterparty_id: string | null;
	job_title: string;
	provider_request: StoredColumnRequest | null;
	unknown_since: string | null;
	first_submission_at: Date | null;
	provider_mode: "column" | "replay" | null;
	provider_key_fingerprint: string | null;
}

interface StoredColumnRequest extends Omit<ColumnAchTransferRequest, "amount"> {
	amount: string;
}

export interface SubmitPayoutOptions {
	mode: "replay" | "column";
	outcome?: "settled" | "returned" | undefined;
	columnApiKey?: string | undefined;
	columnBankAccountId?: string | undefined;
	fetcher?: typeof fetch | undefined;
}

export async function submitPayoutBatch(
	pool: Pool,
	batchId: string,
	options: SubmitPayoutOptions,
): Promise<void> {
	const queued = await pool.query<QueuedAttempt>(
		`SELECT pa.id, pa.obligation_id, pa.amount_minor, pa.idempotency_key,
		        pa.provider_request, pa.unknown_since, pa.first_submission_at, pa.provider_mode, pa.provider_key_fingerprint,
		        c.name AS contractor_name, c.column_counterparty_id, j.title AS job_title
		 FROM payout_attempts pa
		 JOIN obligations o ON o.id = pa.obligation_id
		 JOIN contractors c ON c.id = o.contractor_id
		 JOIN jobs j ON j.id = o.job_id
		 WHERE pa.batch_id = $1 AND pa.status = 'queued'
		 ORDER BY pa.created_at, pa.id`,
		[batchId],
	);
	for (const attempt of queued.rows) {
		await submitAttempt(pool, attempt, options);
	}
	await refreshBatchStatus(pool, batchId);
}

async function submitAttempt(
	pool: Pool,
	attempt: QueuedAttempt,
	options: SubmitPayoutOptions,
	claimed = false,
): Promise<void> {
	const requestStatus = claimed ? "unknown" : "queued";
	const claimId = randomUUID();
	let providerRequest: StoredColumnRequest | null = null;
	let keyFingerprint: string | null = null;
	try {
		if (options.mode === "column") {
			assertSandboxKey(options.columnApiKey);
			keyFingerprint = createHash("sha256")
				.update(options.columnApiKey)
				.digest("hex");
			providerRequest =
				attempt.provider_request ??
				toStoredRequest(buildProviderRequest(attempt, options));
		}
	} catch (error) {
		await recordSubmissionFailure(pool, attempt, {
			error,
			outcomeUnknown: claimed,
			expectedStatus: requestStatus,
		});
		return;
	}
	const claim = await pool.query<{
		provider_request: StoredColumnRequest | null;
	}>(
		`UPDATE payout_attempts
		 SET status = 'submitting', provider_request = COALESCE(provider_request, $3::jsonb),
		     first_submission_at = CASE WHEN $3::jsonb IS NOT NULL THEN COALESCE(first_submission_at, now()) ELSE first_submission_at END,
		     provider_mode = COALESCE(provider_mode, $4), submission_claim_id = $5,
		     provider_key_fingerprint = COALESCE(provider_key_fingerprint, $6),
		     updated_at = now()
		 WHERE id = $1 AND status = $2 AND (provider_mode IS NULL OR provider_mode = $4)
		 AND (provider_key_fingerprint IS NULL OR provider_key_fingerprint = $6)
		 RETURNING provider_request`,
		[
			attempt.id,
			requestStatus,
			providerRequest ? JSON.stringify(providerRequest) : null,
			options.mode,
			claimId,
			keyFingerprint,
		],
	);
	if (claim.rowCount !== 1) return;
	const claimedAttempt = {
		...attempt,
		provider_request: claim.rows[0]?.provider_request ?? providerRequest,
	};
	let providerRequestStarted = false;
	try {
		// Hold the obligation lock until the provider call has actually started.
		// Event intake takes this same lock before committing review evidence.
		const client = await pool.connect();
		let pending: Promise<{ id: string; status: string }> | undefined;
		try {
			await client.query("BEGIN");
			const obligation = await client.query<{ status: string }>(
				"SELECT status FROM obligations WHERE id=$1 FOR UPDATE",
				[attempt.obligation_id],
			);
			if (obligation.rows[0]?.status !== "in_progress") {
				await client.query(
					"UPDATE payout_attempts SET status=$3, error_message='Obligation is no longer eligible for submission.', submission_claim_id=NULL, updated_at=now() WHERE id=$1 AND status='submitting' AND submission_claim_id=$2",
					[attempt.id, claimId, requestStatus],
				);
				await client.query("COMMIT");
				return;
			}
			const review = await client.query(
				`SELECT 1 FROM payout_attempts pa WHERE pa.obligation_id=$1 AND (
				 EXISTS (SELECT 1 FROM column_event_inbox ce WHERE ce.transfer_id=pa.provider_transfer_id AND (ce.disputed=true OR (ce.disposition='review' AND ce.event_type LIKE 'ach.outgoing_transfer.%')))
				 OR EXISTS (SELECT 1 FROM column_event_conflicts cc WHERE cc.transfer_id=pa.provider_transfer_id)
				 OR EXISTS (SELECT 1 FROM column_evidence_lookup_reviews lr WHERE lr.transfer_id=pa.provider_transfer_id)) LIMIT 1`,
				[attempt.obligation_id],
			);
			if (review.rowCount) {
				await client.query(
					"UPDATE payout_attempts SET status=$3, error_message='Event evidence requires review before submission.', submission_claim_id=NULL, updated_at=now() WHERE id=$1 AND status='submitting' AND submission_claim_id=$2",
					[attempt.id, claimId, requestStatus],
				);
				await client.query("COMMIT");
				return;
			}
			pending = createTransfer(claimedAttempt, options, () => {
				providerRequestStarted = true;
			});
			// Observe a fast rejection while COMMIT is in flight.
			pending.catch(() => {});
			await client.query("COMMIT");
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
		const transfer = await pending;
		const recorded = await recordPayoutSubmission(
			pool,
			claimedAttempt,
			transfer.id,
			transfer.status,
			claimId,
		);
		if (recorded && options.mode === "replay" && options.outcome) {
			await resolvePayoutAttempt(pool, claimedAttempt.id, options.outcome);
		}
	} catch (error) {
		const definitiveRejection =
			error instanceof ColumnApiError &&
			error.status < 500 &&
			error.status !== 408 &&
			error.status !== 429;
		await recordSubmissionFailure(pool, claimedAttempt, {
			error,
			outcomeUnknown:
				claimed || (providerRequestStarted && !definitiveRejection),
			expectedStatus: "submitting",
			claimId,
		});
	}
}

export async function retryUnknownPayoutAttempt(
	pool: Pool,
	attemptId: string,
	options: SubmitPayoutOptions,
): Promise<string> {
	const selected = await pool.query<QueuedAttempt & { status: string }>(
		`SELECT pa.id, pa.obligation_id, pa.amount_minor, pa.idempotency_key,
		        pa.status, pa.provider_request, pa.unknown_since, pa.first_submission_at, pa.provider_mode, pa.provider_key_fingerprint,
	        c.name AS contractor_name, c.column_counterparty_id,
		        j.title AS job_title
		 FROM payout_attempts pa
		 JOIN obligations o ON o.id = pa.obligation_id
		 JOIN contractors c ON c.id = o.contractor_id
		 JOIN jobs j ON j.id = o.job_id
		 WHERE pa.id = $1`,
		[attemptId],
	);
	const attempt = selected.rows[0];
	if (!attempt) throw new Error("Payout attempt not found.");
	if (!attempt.provider_mode || attempt.provider_mode !== options.mode) {
		throw new Error(
			"Payout provider mode does not match; inspect the original attempt manually.",
		);
	}
	if (options.mode === "column") {
		assertSandboxKey(options.columnApiKey);
		const fingerprint = createHash("sha256")
			.update(options.columnApiKey)
			.digest("hex");
		if (
			!attempt.provider_key_fingerprint ||
			attempt.provider_key_fingerprint !== fingerprint
		) {
			throw new Error(
				"Sandbox credential identity does not match the original attempt; inspect it manually.",
			);
		}
	}
	if (attempt.status === "submitting") {
		const stale = await pool.query(
			`UPDATE payout_attempts SET status = 'unknown', submission_claim_id = NULL,
			 unknown_since = COALESCE(unknown_since, now()), updated_at = now()
			 WHERE id = $1 AND status = 'submitting' AND provider_mode = $2
			 AND updated_at <= now() - interval '5 minutes'`,
			[attemptId, options.mode],
		);
		if (stale.rowCount !== 1)
			throw new Error(
				"Submission is still active or already recovered; wait before retrying.",
			);
		attempt.status = "unknown";
	}
	if (attempt.status !== "unknown") {
		throw new Error(
			"Only payouts with an unknown provider response can recover.",
		);
	}
	const firstSubmission = attempt.first_submission_at;
	if (
		options.mode === "column" &&
		(!attempt.provider_request || !firstSubmission)
	) {
		throw new Error(
			"This attempt has no immutable provider request evidence; inspect it manually.",
		);
	}
	if (
		options.mode === "column" &&
		(!Number.isFinite(firstSubmission?.getTime()) ||
			(firstSubmission?.getTime() ?? 0) > Date.now() ||
			Date.now() - (firstSubmission?.getTime() ?? 0) >=
				29 * 24 * 60 * 60 * 1000)
	) {
		throw new Error(
			"Column's idempotency safety window may have expired; inspect the transfer manually.",
		);
	}
	await submitAttempt(pool, attempt, options, true);
	const latest = await pool.query<{ status: string; batch_id: string }>(
		"SELECT status, batch_id FROM payout_attempts WHERE id = $1",
		[attemptId],
	);
	const row = latest.rows[0];
	if (row) await refreshBatchStatus(pool, row.batch_id);
	return row?.status ?? "unknown";
}

export async function simulateLostProviderResponse(
	pool: Pool,
	obligationId: string,
): Promise<{ batchId: string; attemptId: string; providerTransferId: string }> {
	const batch = await createPayoutBatch(pool, [obligationId]);
	const attempt = batch.attempts[0];
	if (!attempt) throw new Error("Could not create the simulated payout.");
	const providerTransferId = `replay_${attempt.id}`;
	await pool.query(
		`UPDATE payout_attempts SET status = 'unknown', provider_mode = 'replay', provider_status = 'initiated',
		 provider_transfer_id = $2,
		 error_message = 'Simulated provider response was lost.' WHERE id = $1`,
		[attempt.id, providerTransferId],
	);
	await refreshBatchStatus(pool, batch.id);
	return { batchId: batch.id, attemptId: attempt.id, providerTransferId };
}

export async function simulateMissingLedgerEntry(
	pool: Pool,
	obligationId: string,
): Promise<{ batchId: string; attemptId: string; providerTransferId: string }> {
	const batch = await createPayoutBatch(pool, [obligationId]);
	const attempt = batch.attempts[0];
	if (!attempt) throw new Error("Could not create the simulated payout.");
	const providerTransferId = `replay_missing_ledger_${attempt.id}`;
	await pool.query(
		`UPDATE payout_attempts SET status = 'settled', provider_mode = 'replay', provider_transfer_id = $2,
		 error_message = 'Replay scenario: provider settled without a ledger posting.'
		 WHERE id = $1`,
		[attempt.id, providerTransferId],
	);
	await pool.query("UPDATE obligations SET status = 'paid' WHERE id = $1", [
		obligationId,
	]);
	await refreshBatchStatus(pool, batch.id);
	return { batchId: batch.id, attemptId: attempt.id, providerTransferId };
}

async function createTransfer(
	attempt: QueuedAttempt,
	options: SubmitPayoutOptions,
	markProviderRequestStarted: () => void,
): Promise<{ id: string; status: string }> {
	if (options.mode === "replay") {
		return { id: `replay_${attempt.id}`, status: "initiated" };
	}
	if (!options.columnApiKey || !options.columnBankAccountId) {
		throw new Error("Column sandbox API key and bank account ID are required.");
	}
	if (!attempt.provider_request) {
		throw new Error("This payout has no immutable Column request to submit.");
	}
	markProviderRequestStarted();
	return createAchTransfer(
		{
			...attempt.provider_request,
			amount: BigInt(attempt.provider_request.amount),
			apiKey: options.columnApiKey,
		},
		options.fetcher,
	);
}

function buildProviderRequest(
	attempt: QueuedAttempt,
	options: SubmitPayoutOptions,
): ColumnAchTransferRequest {
	if (!options.columnBankAccountId) {
		throw new Error("Column sandbox bank account ID is required.");
	}
	if (!attempt.column_counterparty_id) {
		throw new Error(
			`${attempt.contractor_name} needs a Column counterparty ID.`,
		);
	}
	return {
		bankAccountId: options.columnBankAccountId,
		counterpartyId: attempt.column_counterparty_id,
		amount: BigInt(attempt.amount_minor),
		description: `Payout: ${attempt.job_title}`.slice(0, 255),
		idempotencyKey: attempt.idempotency_key,
	};
}

function toStoredRequest(
	request: ColumnAchTransferRequest,
): StoredColumnRequest {
	return { ...request, amount: request.amount.toString() };
}

async function recordSubmissionFailure(
	pool: Pool,
	attempt: QueuedAttempt,
	failure: {
		error: unknown;
		outcomeUnknown: boolean;
		expectedStatus: string;
		claimId?: string;
	},
): Promise<void> {
	const { error, outcomeUnknown, expectedStatus, claimId } = failure;
	const message =
		error instanceof Error ? error.message : "Provider outcome is unknown.";
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const updated = await client.query(
			`UPDATE payout_attempts SET status = $2, error_message = $3,
		 unknown_since = CASE WHEN $2 = 'unknown' THEN COALESCE(unknown_since, now()) ELSE unknown_since END,
		 updated_at = now()
		 WHERE id = $1 AND status = $4
		 AND ($4 <> 'submitting' OR submission_claim_id = $5::uuid)`,
			[
				attempt.id,
				outcomeUnknown ? "unknown" : "failed",
				message,
				expectedStatus,
				claimId ?? null,
			],
		);
		if (updated.rowCount === 1 && !outcomeUnknown) {
			await client.query(
				"UPDATE obligations SET status = 'due' WHERE id = $1",
				[attempt.obligation_id],
			);
		}
		await client.query("COMMIT");
	} catch (cause) {
		await client.query("ROLLBACK");
		throw cause;
	} finally {
		client.release();
	}
}

async function recordPayoutSubmission(
	pool: Pool,
	attempt: Pick<QueuedAttempt, "id" | "obligation_id" | "amount_minor">,
	transferId: string,
	providerStatus: string,
	claimId: string,
): Promise<boolean> {
	const client = await pool.connect();
	const amount = BigInt(attempt.amount_minor);
	const journalId = randomUUID();
	const journal = createBalancedJournal({
		sourceType: "payout_submitted",
		sourceId: attempt.id,
		lines: [
			{ account: "contractor_payable", debit: amount, credit: 0n },
			{ account: "money_in_transit", debit: 0n, credit: amount },
		],
	});

	try {
		await client.query("BEGIN");
		const claim = await client.query(
			"SELECT id FROM payout_attempts WHERE id = $1 AND status = 'submitting' AND submission_claim_id = $2 FOR UPDATE",
			[attempt.id, claimId],
		);
		if (!claim.rowCount) {
			await client.query("ROLLBACK");
			return false;
		}
		await client.query(
			`INSERT INTO ledger_journals (id, source_type, source_id)
			 VALUES ($1, $2, $3)`,
			[journalId, journal.sourceType, journal.sourceId],
		);
		await client.query(
			`INSERT INTO ledger_entries
			   (journal_id, account, debit_minor, credit_minor, obligation_id)
			 VALUES ($1, 'contractor_payable', $2, 0, $3),
			        ($1, 'money_in_transit', 0, $2, NULL)`,
			[journalId, amount.toString(), attempt.obligation_id],
		);
		await client.query(
			`UPDATE payout_attempts
			 SET status = 'submitted', provider_status = $3,
			     provider_transfer_id = $2, error_message = NULL, updated_at = now()
			 WHERE id = $1 AND status = 'submitting'`,
			[attempt.id, transferId, providerStatus],
		);
		await client.query("COMMIT");
		return true;
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	} finally {
		client.release();
	}
}

export { syncPayoutBatch } from "./sync";
export type { SyncPayoutOptions } from "./sync";
