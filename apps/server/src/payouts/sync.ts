import type { Pool } from "pg";
import { getAchTransfer } from "../providers/column";
import {
	refreshBatchStatus,
	refreshBatchStatusInTransaction,
	resolvePayoutAttemptInTransaction,
} from "./store";

interface Attempt {
	id: string;
	batch_id: string;
	provider_transfer_id: string | null;
	status: string;
	provider_mode: "column" | "replay" | null;
	provider_request: { bankAccountId: string; amount: string } | null;
}

export interface SyncPayoutOptions {
	apiKey: string;
	fetcher?: typeof fetch | undefined;
}

export async function syncPayoutBatch(
	pool: Pool,
	batchId: string,
	options: SyncPayoutOptions,
): Promise<{ settled: number; returned: number; pending: number }> {
	const batch = await pool.query(
		"SELECT id FROM payout_batches WHERE id::text = $1",
		[batchId],
	);
	if (!batch.rowCount) throw new Error("Payout batch not found.");
	const attempts = await pool.query<Attempt>(
		`SELECT id, batch_id, provider_transfer_id, status, provider_request, provider_mode FROM payout_attempts
		 WHERE batch_id = $1 AND status IN ('initiated', 'submitted', 'settled')
		 ORDER BY created_at, id`,
		[batchId],
	);
	const result = { settled: 0, returned: 0, pending: 0 };
	for (const attempt of attempts.rows) {
		const outcome = await syncAttempt(pool, attempt, options);
		result[outcome] += 1;
	}
	await refreshBatchStatus(pool, batchId);
	return result;
}

async function syncAttempt(
	pool: Pool,
	attempt: Attempt,
	options: SyncPayoutOptions,
): Promise<"settled" | "returned" | "pending"> {
	if (!attempt.provider_transfer_id) return "pending";
	if (attempt.provider_mode !== "column") {
		throw new Error(
			"Payout provider mode does not match; inspect the original attempt manually.",
		);
	}
	const transfer = await getAchTransfer(
		options.apiKey,
		attempt.provider_transfer_id,
		options.fetcher,
	);
	if (transfer.id !== attempt.provider_transfer_id)
		throw new Error("Column transfer lookup returned a different transfer ID.");
	const expected = attempt.provider_request;
	if (!expected)
		throw new Error(
			"Column transfer evidence does not match the saved payout request; review manually.",
		);
	const sameAccount = transfer.bankAccountId === expected.bankAccountId;
	const sameAmount =
		transfer.amount !== undefined &&
		String(transfer.amount) === expected.amount;
	if (
		!sameAccount ||
		!sameAmount ||
		transfer.direction !== "credit" ||
		transfer.currencyCode !== "USD"
	) {
		throw new Error(
			"Column transfer evidence does not match the saved payout request; review manually.",
		);
	}
	if (transfer.returnEvidenceConflicting)
		throw new Error("Conflicting Column return codes require manual review.");
	const status = transfer.status.toLowerCase();
	if (
		[
			"noc",
			"return_dishonored",
			"return_dishonored_funds_unlocked",
			"return_contested",
		].includes(status)
	) {
		throw new Error("Column return or correction requires manual review.");
	}
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const current = await client.query<{
			status: string;
			provider_mode: string;
			obligation_id: string;
		}>(
			"SELECT status, provider_mode, obligation_id FROM payout_attempts WHERE id=$1 FOR UPDATE",
			[attempt.id],
		);
		const row = current.rows[0];
		if (!row || row.provider_mode !== "column")
			throw new Error(
				"Payout provider mode does not match; inspect the original attempt manually.",
			);
		await client.query("SELECT id FROM obligations WHERE id=$1 FOR UPDATE", [
			row.obligation_id,
		]);
		const review = await client.query(
			`SELECT 1 FROM column_event_inbox WHERE transfer_id=$1 AND
		 (disputed=true OR (disposition='review' AND event_type LIKE 'ach.outgoing_transfer.%'))
		 UNION ALL SELECT 1 FROM column_event_conflicts WHERE transfer_id=$1
		 UNION ALL SELECT 1 FROM column_evidence_lookup_reviews WHERE transfer_id=$1 LIMIT 1`,
			[attempt.provider_transfer_id],
		);
		if (review.rowCount)
			throw new Error("Event evidence requires manual review before sync.");
		if (row.status === "returned") {
			await client.query("COMMIT");
			return "pending";
		}
		if (status === "canceled" && row.status === "settled")
			throw new Error(
				"A cancellation after settlement requires manual review.",
			);
		let outcome: "settled" | "returned" | "pending" = "pending";
		if (status === "settled" || status === "completed") {
			await resolvePayoutAttemptInTransaction(
				client,
				attempt.id,
				"settled",
				undefined,
				true,
				"column",
			);
			outcome = "settled";
		} else if (status === "returned" || status === "canceled") {
			await resolvePayoutAttemptInTransaction(
				client,
				attempt.id,
				"returned",
				transfer.returnCode ?? (status === "canceled" ? "CANCELED" : undefined),
				status !== "canceled",
				"column",
			);
			outcome = "returned";
		}
		await client.query(
			"UPDATE payout_attempts SET provider_status=CASE WHEN provider_status='completed' AND $2='settled' THEN provider_status ELSE $2 END, updated_at=now() WHERE id=$1",
			[attempt.id, status],
		);
		if (outcome !== "pending")
			await refreshBatchStatusInTransaction(client, attempt.batch_id);
		await client.query("COMMIT");
		return outcome;
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	} finally {
		client.release();
	}
}
