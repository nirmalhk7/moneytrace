import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { migrate } from "../src/database/migrate";
import { createIsolatedTestPool } from "./test-pool";

let pool: Pool;
let cleanup: () => Promise<void>;
const databaseUrl =
	process.env.TEST_DATABASE_URL ??
	"postgres://money_trace:money_trace@127.0.0.1:5432/money_trace_test";

describe("isolated two-legged funding and reserve ledger", () => {
	beforeEach(async () => {
		const isolated = await createIsolatedTestPool();
		pool = isolated.pool;
		cleanup = isolated.cleanup;
		await migrate(pool);
	});
	afterEach(async () => {
		await cleanup();
	});
	it("blocks pending and returned funding, conserves assets through hold, cancel, clear and payout", async () => {
		const app = buildApp(pool, { bankMode: "replay", databaseUrl });
		try {
			const before = await pool.query<{ n: string }>(
				"SELECT count(*)::text AS n FROM ledger_journals",
			);
			const response = await app.inject({
				method: "POST",
				url: "/api/incidents/funding-reserve",
			});
			expect(response.statusCode, response.body).toBe(201);
			const result = response.json();
			expect(result.source).toBe("replay");
			expect(result.success.blockedWhilePending).toBe(true);
			expect(result.success.decisions).toEqual([
				"applied",
				"applied",
				"duplicate",
				"ignored",
			]);
			expect(result.success.checkpoints).toMatchObject([
				{
					label: "Debit pending",
					pending: "10000",
					bankCash: "0",
					unallocated: "0",
					attempts: 0,
					balanced: true,
				},
				{
					label: "Debit settled; funds available",
					pending: "0",
					bankCash: "10000",
					unallocated: "10000",
					attempts: 0,
					balanced: true,
				},
				{
					label: "Reserve hold",
					bankCash: "8000",
					holding: "2000",
					reserve: "0",
					balanced: true,
				},
				{
					label: "Hold canceled",
					bankCash: "10000",
					holding: "0",
					reserve: "0",
					balanced: true,
				},
				{
					label: "Reserve book transfer cleared",
					bankCash: "8000",
					holding: "0",
					reserve: "2000",
					balanced: true,
				},
				{
					label: "Simulated contractor payout settled",
					bankCash: "1000",
					holding: "0",
					reserve: "2000",
					payable: "0",
					fee: "3000",
					attempts: 1,
					balanced: true,
				},
			]);
			expect(result.returned.decisions).toEqual([
				"applied",
				"applied",
				"duplicate",
				"ignored",
			]);
			expect(result.returned.checkpoints[1]).toMatchObject({
				pending: "0",
				bankCash: "0",
				unallocated: "0",
				attempts: 0,
				balanced: true,
			});
			for (const scenario of [result.success, result.returned]) {
				for (const journal of scenario.journals) {
					const totals = journal.lines.reduce(
						(
							sum: { debit: bigint; credit: bigint },
							line: { debitMinor: string; creditMinor: string },
						) => ({
							debit: sum.debit + BigInt(line.debitMinor),
							credit: sum.credit + BigInt(line.creditMinor),
						}),
						{ debit: 0n, credit: 0n },
					);
					expect(totals.debit).toBe(totals.credit);
				}
			}
			const saved = await app.inject({
				method: "GET",
				url: `/api/incidents/funding-reserve/${result.runId}`,
			});
			expect(saved.json()).toEqual(result);
			expect(
				(
					await pool.query<{ n: string }>(
						"SELECT count(*)::text AS n FROM ledger_journals",
					)
				).rows[0]?.n,
			).toBe(before.rows[0]?.n);
		} finally {
			await app.close();
		}
	});
	it("does not run in Column mode", async () => {
		const app = buildApp(pool, { bankMode: "column", databaseUrl });
		try {
			expect(
				(
					await app.inject({
						method: "POST",
						url: "/api/incidents/funding-reserve",
					})
				).statusCode,
			).toBe(400);
		} finally {
			await app.close();
		}
	});
});
