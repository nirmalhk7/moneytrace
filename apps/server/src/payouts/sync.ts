import type { Pool } from "pg";
import { getAchTransfer } from "../providers/column";
import { refreshBatchStatus, resolvePayoutAttempt } from "./store";

interface Attempt {
	id: string;
	provider_transfer_id: string | null;
	status: string;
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
		`SELECT id, provider_transfer_id, status, provider_request FROM payout_attempts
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
	if (!sameAccount || !sameAmount || transfer.direction !== "credit") {
		throw new Error(
			"Column transfer evidence does not match the saved payout request; review manually.",
		);
	}
	if (transfer.returnEvidenceConflicting)
		throw new Error("Conflicting Column return codes require manual review.");
	const status = transfer.status.toLowerCase();
	if (status === "canceled" && attempt.status === "settled")
		throw new Error("A cancellation after settlement requires manual review.");
	await pool.query(
		"UPDATE payout_attempts SET provider_status = $2, updated_at = now() WHERE id = $1",
		[attempt.id, status],
	);
	if (status === "settled" || status === "completed") {
		await resolvePayoutAttempt(pool, attempt.id, "settled");
		return "settled";
	}
	if (status === "returned" || status === "canceled") {
		await resolvePayoutAttempt(
			pool,
			attempt.id,
			"returned",
			transfer.returnCode ?? (status === "canceled" ? "CANCELED" : undefined),
			status !== "canceled",
		);
		return "returned";
	}
	return "pending";
}
