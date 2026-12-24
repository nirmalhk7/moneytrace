import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app";
import {
	advanceColumnBackfill,
	startColumnBackfill,
} from "../src/column-events/backfill";
import { migrate } from "../src/database/migrate";
import { approveJob, createDraftJob } from "../src/jobs/store";
import { createPayoutBatch } from "../src/payouts/store";
import { submitPayoutBatch } from "../src/payouts/submissions";
import { createIsolatedTestPool } from "./test-pool";

let pool: Pool;
let cleanup: () => Promise<void>;
let attemptId: string;
const range = {
	transferId: "acht_backfill",
	from: "2026-12-01T00:00:00Z",
	to: "2026-12-31T23:59:59Z",
};
function event(id: string, kind: string, created_at: string) {
	return {
		id,
		type: `ach.outgoing_transfer.${kind}`,
		created_at,
		data: {
			id: range.transferId,
			bank_account_id: "bacc_test",
			amount: 9000,
			type: "CREDIT",
			currency_code: "USD",
			return_details: kind === "returned" ? [{ return_code: "R02" }] : [],
		},
	};
}

describe("sandbox event backfill", () => {
	beforeEach(async () => {
		const isolated = await createIsolatedTestPool();
		pool = isolated.pool;
		cleanup = isolated.cleanup;
		await migrate(pool);
		await pool.query(
			"UPDATE contractors SET column_counterparty_id='cpty_test' WHERE id='contractor_mara'",
		);
		const job = await createDraftJob(pool, {
			title: "Backfill fixture",
			gross: 10000n,
			platformFee: 1000n,
			allocations: [{ contractorId: "contractor_mara", amount: 9000n }],
		});
		await approveJob(pool, job.id);
		const obligation = await pool.query<{ id: string }>(
			"SELECT id FROM obligations WHERE job_id=$1",
			[job.id],
		);
		const batch = await createPayoutBatch(pool, [obligation.rows[0]?.id ?? ""]);
		attemptId = batch.attempts[0]?.id ?? "";
		await submitPayoutBatch(pool, batch.id, {
			mode: "column",
			columnApiKey: "test_key",
			columnBankAccountId: "bacc_test",
			fetcher: vi
				.fn<typeof fetch>()
				.mockResolvedValue(
					Response.json(
						{ id: range.transferId, status: "initiated" },
						{ status: 201 },
					),
				),
		});
	});
	afterEach(async () => {
		await cleanup();
	});

	it("resumes pages through the API and handles a return before older settlement", async () => {
		const latest = event("evt_return", "returned", "2026-12-21T12:00:00Z");
		const older = event("evt_settlement", "settled", "2026-12-20T12:00:00Z");
		const fetcher = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(
				Response.json({ events: [latest], has_more: true }),
			)
			.mockResolvedValueOnce(
				Response.json({ events: [older], has_more: false }),
			);
		const app = buildApp(pool, {
			bankMode: "column",
			columnApiKey: "test_key",
			columnFetcher: fetcher,
		});
		try {
			const start = await app.inject({
				method: "POST",
				url: "/api/column/backfills",
				payload: range,
			});
			expect(start.statusCode).toBe(201);
			const id = start.json().id;
			const first = await app.inject({
				method: "POST",
				url: `/api/column/backfills/${id}/advance`,
			});
			expect(first.json()).toEqual({
				complete: false,
				pages: 1,
				eventCount: 1,
			});
			expect(
				(
					await pool.query<{ status: string }>(
						"SELECT status FROM payout_attempts WHERE id=$1",
						[attemptId],
					)
				).rows[0]?.status,
			).toBe("submitted");
			const second = await app.inject({
				method: "POST",
				url: `/api/column/backfills/${id}/advance`,
			});
			expect(second.json()).toEqual({
				complete: true,
				pages: 2,
				eventCount: 2,
			});
			expect(
				(
					await pool.query<{ status: string }>(
						"SELECT status FROM payout_attempts WHERE id=$1",
						[attemptId],
					)
				).rows[0]?.status,
			).toBe("returned");
			const url = new URL(String(fetcher.mock.calls[1]?.[0]));
			expect(url.searchParams.get("starting_after")).toBe("evt_return");
			expect(url.searchParams.get("object_ids")).toBe(range.transferId);
			expect(
				fetcher.mock.calls.every(([, init]) => init?.method === "GET"),
			).toBe(true);
		} finally {
			await app.close();
		}
	});

	it("replays a page safely after a crash before checkpoint", async () => {
		const run = await startColumnBackfill(pool, range, "test_key");
		const payload = {
			events: [event("evt_replayed", "settled", "2026-12-20T12:00:00Z")],
			has_more: false,
		};
		const fetcher = vi
			.fn<typeof fetch>()
			.mockImplementation(async () => Response.json(payload));
		await pool.query(
			`CREATE FUNCTION fail_checkpoint() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.pages > OLD.pages THEN RAISE EXCEPTION 'checkpoint crash'; END IF; RETURN NEW; END $$`,
		);
		await pool.query(
			"CREATE TRIGGER fail_checkpoint BEFORE UPDATE ON column_backfill_runs FOR EACH ROW EXECUTE FUNCTION fail_checkpoint()",
		);
		await expect(
			advanceColumnBackfill(pool, run.id, "test_key", fetcher),
		).rejects.toThrow("checkpoint crash");
		await pool.query("DROP TRIGGER fail_checkpoint ON column_backfill_runs");
		expect(
			await advanceColumnBackfill(pool, run.id, "test_key", fetcher),
		).toEqual({ complete: true, pages: 1, eventCount: 1 });
		expect(
			(
				await pool.query(
					"SELECT id FROM ledger_journals WHERE source_type='payout_settled' AND source_id=$1",
					[attemptId],
				)
			).rowCount,
		).toBe(1);
	});

	it("rejects unsafe keys and malformed pagination without advancing the cursor", async () => {
		const fetcher = vi.fn<typeof fetch>();
		await expect(startColumnBackfill(pool, range, "live_key")).rejects.toThrow(
			"sandbox",
		);
		expect(fetcher).not.toHaveBeenCalled();
		const run = await startColumnBackfill(pool, range, "test_key");
		await expect(
			advanceColumnBackfill(pool, run.id, "test_other", fetcher),
		).rejects.toThrow("another sandbox key");
		expect(fetcher).not.toHaveBeenCalled();
		fetcher.mockResolvedValueOnce(
			Response.json({ events: [], has_more: true }),
		);
		await expect(
			advanceColumnBackfill(pool, run.id, "test_key", fetcher),
		).rejects.toThrow("cursor did not advance");
		const state = await pool.query<{
			cursor: string | null;
			pages: number;
			complete: boolean;
		}>("SELECT cursor, pages, complete FROM column_backfill_runs WHERE id=$1", [
			run.id,
		]);
		expect(state.rows[0]).toEqual({ cursor: null, pages: 0, complete: false });
	});
});
