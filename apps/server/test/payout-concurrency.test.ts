import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { buildApp } from "../src/app";
import { approveJob, createDraftJob } from "../src/jobs/store";
import { refreshBatchStatus, resolvePayoutAttempt } from "../src/payouts/store";
import { createIsolatedTestPool } from "./test-pool";

async function createDueObligation(
	pool: Pool,
	amount: bigint,
): Promise<string> {
	const job = await createDraftJob(pool, {
		title: "Payout concurrency fixture",
		gross: amount,
		platformFee: 0n,
		allocations: [{ contractorId: "contractor_mara", amount }],
	});
	await approveJob(pool, job.id);
	const obligations = await pool.query<{ id: string }>(
		"SELECT id FROM obligations WHERE job_id = $1",
		[job.id],
	);
	const obligation = obligations.rows[0];
	if (!obligation) throw new Error("Expected a due obligation");
	return obligation.id;
}

describe("concurrent payout state changes", () => {
	it("checks cash and reservations from the same snapshot when a payout settles", async () => {
		const { pool, cleanup } = await createIsolatedTestPool();
		const app = buildApp(pool, { bankMode: "replay" });
		try {
			await app.ready();
			const first = await createDueObligation(pool, 6000n);
			const second = await createDueObligation(pool, 7000n);
			await pool.query(
				`WITH withdrawal AS (
				   INSERT INTO ledger_journals (id, source_type, source_id)
				   VALUES ($1::uuid, 'test_cash_withdrawal', $1::uuid::text) RETURNING id
				 )
				 INSERT INTO ledger_entries (journal_id, account, debit_minor, credit_minor)
				 SELECT id, 'money_in_transit', 990000, 0 FROM withdrawal
				 UNION ALL
				 SELECT id, 'bank_cash', 0, 990000 FROM withdrawal`,
				[randomUUID()],
			);
			const submit = (obligationId: string) =>
				app.inject({
					method: "POST",
					url: "/api/payout-batches",
					payload: { obligationIds: [obligationId] },
				});
			const submitted = await submit(first);
			expect(submitted.statusCode).toBe(201);
			const attempts = await pool.query<{ id: string }>(
				"SELECT id FROM payout_attempts WHERE batch_id = $1",
				[submitted.json().id],
			);
			const attempt = attempts.rows[0];
			if (!attempt) throw new Error("Expected a payout attempt");
			const client = await pool.connect();
			const query = client.query;
			const execute = query.bind(client) as (
				sql: string,
				args?: unknown[],
			) => Promise<unknown>;
			const connect = vi.spyOn(pool, "connect");
			connect.mockImplementationOnce((async () => client) as Pool["connect"]);
			let didSettle = false;
			client.query = (async (sql: string, args?: unknown[]) => {
				const result = await execute(sql, args);
				if (sql.includes("FROM ledger_entries WHERE account = 'bank_cash'")) {
					await resolvePayoutAttempt(pool, attempt.id, "settled");
					didSettle = true;
				}
				return result;
			}) as typeof query;
			try {
				const next = await submit(second);
				expect(didSettle).toBe(true);
				expect(next.statusCode).toBe(400);
				expect(next.json()).toMatchObject({
					error: "Insufficient available bank cash.",
				});
			} finally {
				client.query = query;
				connect.mockRestore();
			}
		} finally {
			await app.close();
			await cleanup();
		}
	});

	it("refreshes with a new snapshot after waiting for a batch update", async () => {
		const { pool, cleanup } = await createIsolatedTestPool();
		const app = buildApp(pool, { bankMode: "replay" });
		try {
			await app.ready();
			const obligationId = await createDueObligation(pool, 9000n);
			const submitted = await app.inject({
				method: "POST",
				url: "/api/payout-batches",
				payload: { obligationIds: [obligationId] },
			});
			expect(submitted.statusCode).toBe(201);
			const batchId = submitted.json().id as string;
			const client = await pool.connect();
			let refresh: Promise<void> | undefined;
			try {
				const backend = await client.query<{ pid: number }>(
					"SELECT pg_backend_pid() AS pid",
				);
				const backendRow = backend.rows[0];
				if (!backendRow) throw new Error("Expected PostgreSQL backend PID");
				await client.query("BEGIN");
				await client.query(
					"UPDATE payout_batches SET status = 'completed' WHERE id = $1",
					[batchId],
				);
				await client.query(
					"UPDATE payout_attempts SET status = 'settled' WHERE batch_id = $1",
					[batchId],
				);

				refresh = refreshBatchStatus(pool, batchId);
				let waiting = false;
				for (let attempt = 0; attempt < 100; attempt += 1) {
					const result = await pool.query<{ waiting: boolean }>(
						`SELECT EXISTS (SELECT 1 FROM pg_stat_activity
						 WHERE $1::int = ANY(pg_blocking_pids(pid))) AS waiting`,
						[backendRow.pid],
					);
					waiting = result.rows[0]?.waiting ?? false;
					if (waiting) break;
					await setTimeout(10);
				}
				expect(waiting).toBe(true);
				await client.query("COMMIT");
			} finally {
				await client.query("ROLLBACK");
				client.release();
				await refresh;
			}

			const result = await pool.query(
				"SELECT status FROM payout_batches WHERE id = $1",
				[batchId],
			);
			expect(result.rows).toEqual([{ status: "completed" }]);
		} finally {
			await app.close();
			await cleanup();
		}
	});
});
