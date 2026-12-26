import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app";
import {
	advanceActivityRun,
	getActivityRun,
	startActivityRun,
} from "../src/column-events/activities";
import {
	advanceColumnBackfill,
	getColumnBackfill,
	startColumnBackfill,
} from "../src/column-events/backfill";
import { ingestColumnEvent } from "../src/column-events/inbox";
import {
	advanceLookup,
	getLookup,
	startLookup,
} from "../src/column-events/lookups";
import { migrate } from "../src/database/migrate";
import { approveJob, createDraftJob } from "../src/jobs/store";
import { createPayoutBatch, resolvePayoutAttempt } from "../src/payouts/store";
import { submitPayoutBatch } from "../src/payouts/submissions";
import { compareBucketEvidence } from "../src/reconciliation/bucket-match";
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

	it("persists and resumes ordered activity pages using documented activity IDs", async () => {
		const run = await startActivityRun(pool, range, "test_key");
		const activity = (id: string, settlement_date: string) => ({
			activity_line_item_id: id,
			amount: -9000,
			bank_account_id: "bacc_test",
			running_balance: 991000,
			settlement_date,
			transaction_id: range.transferId,
			type: "ACH",
			account_number: "private-activity-field",
		});
		const fetcher = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(
				Response.json({
					activity_line_items: [activity("lent_2", "2026-12-21T00:00:00Z")],
					currency_code: "USD",
					has_more: true,
				}),
			)
			.mockResolvedValueOnce(
				Response.json({
					activity_line_items: [activity("lent_1", "2026-12-20T00:00:00Z")],
					currency_code: "USD",
					has_more: false,
				}),
			);
		const first = await advanceActivityRun(pool, run.id, "test_key", fetcher);
		expect(JSON.stringify(first)).not.toContain("private-activity-field");
		expect(first).toMatchObject({
			status: "ready",
			pages: 1,
			rowCount: 1,
			cursor: "lent_2",
		});
		const second = await advanceActivityRun(pool, run.id, "test_key", fetcher);
		expect(second).toMatchObject({ status: "complete", pages: 2, rowCount: 2 });
		expect(
			new URL(String(fetcher.mock.calls[1]?.[0])).searchParams.get(
				"starting_after",
			),
		).toBe("lent_2");
		expect((await getActivityRun(pool, run.id, "test_key")).rows).toHaveLength(
			2,
		);
	});

	it("compares matching payout journals and leaves unmapped balance buckets unresolved", async () => {
		await resolvePayoutAttempt(
			pool,
			attemptId,
			"settled",
			undefined,
			true,
			"column",
		);
		const row = {
			bank_account_id: "bacc_test",
			transaction_id: range.transferId,
			transaction_type: "ach.outgoing_transfer.settled",
			currency: "USD",
			effective_at_utc: "2026-12-20T12:00:00Z",
			available_amount: "-9000",
			pending_amount: "0",
			locked_amount: "0",
			holding_amount: "0",
		};
		const result = await compareBucketEvidence(
			pool,
			{ rows: [row] },
			"test_key",
		);
		expect(result.rows[0]).toMatchObject({
			available: { status: "matched", ledgerAmount: "-9000" },
			pending: { status: "matched", ledgerAmount: "0" },
			locked: { status: "unresolved" },
			holding: { status: "matched", ledgerAmount: "0" },
		});
		const duplicate = await compareBucketEvidence(
			pool,
			{ rows: [row, row] },
			"test_key",
		);
		expect(duplicate.rows[0]?.available.status).toBe("unresolved");
		const mismatch = await compareBucketEvidence(
			pool,
			{ rows: [{ ...row, available_amount: "-8999" }] },
			"test_key",
		);
		expect(mismatch.rows[0]?.available.status).toBe("mismatch");
		const bucketMismatch = await compareBucketEvidence(
			pool,
			{ rows: [{ ...row, pending_amount: "1", holding_amount: "-1" }] },
			"test_key",
		);
		expect(bucketMismatch.rows[0]?.pending.status).toBe("mismatch");
		expect(bucketMismatch.rows[0]?.holding.status).toBe("mismatch");
		const wrong = await compareBucketEvidence(
			pool,
			{ rows: [row] },
			"test_other",
		);
		expect(wrong.rows[0]?.available.status).toBe("unresolved");
	});

	it("does not advance or fetch under invalid activity evidence or authorization", async () => {
		await expect(startActivityRun(pool, range, "test_other")).rejects.toThrow(
			"matching sandbox credential",
		);
		const run = await startActivityRun(pool, range, "test_key");
		const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
			Response.json({
				activity_line_items: [],
				currency_code: "USD",
				has_more: true,
			}),
		);
		await expect(
			advanceActivityRun(pool, run.id, "test_key", fetcher),
		).rejects.toThrow("no usable next cursor");
		expect(await getActivityRun(pool, run.id, "test_key")).toMatchObject({
			status: "ready",
			pages: 0,
			rowCount: 0,
		});
		const denied = buildApp(pool, {
			bankMode: "column",
			columnApiKey: "test_key",
			columnFetcher: fetcher,
		});
		try {
			expect(
				(
					await denied.inject({
						method: "POST",
						url: "/api/column/activity-runs",
						payload: range,
					})
				).statusCode,
			).toBe(400);
		} finally {
			await denied.close();
		}
		expect(fetcher).toHaveBeenCalledOnce();
	});

	it("exports a durable activity snapshot only when local evidence tools are enabled", async () => {
		const fetcher = vi.fn<typeof fetch>().mockImplementation(async () =>
			Response.json({
				activity_line_items: [
					{
						activity_line_item_id: "lent_1",
						amount: -9000,
						bank_account_id: "bacc_test",
						running_balance: 991000,
						settlement_date: "2026-12-20T00:00:00Z",
						transaction_id: range.transferId,
						type: "ACH",
					},
				],
				currency_code: "USD",
				has_more: false,
			}),
		);
		const app = buildApp(pool, {
			bankMode: "column",
			localEvidenceTools: true,
			columnApiKey: "test_key",
			columnFetcher: fetcher,
		});
		try {
			const started = await app.inject({
				method: "POST",
				url: "/api/column/activity-runs",
				payload: range,
			});
			expect(started.statusCode).toBe(201);
			const id = started.json().id;
			expect(
				(
					await app.inject({
						method: "POST",
						url: `/api/column/activity-runs/${id}/advance`,
					})
				).json(),
			).toMatchObject({ status: "complete", rowCount: 1 });
			const exported = await app.inject({
				method: "GET",
				url: `/api/column/activity-runs/${id}/export`,
			});
			expect(exported.json()).toMatchObject({
				source: "sandbox-activity-api-unverified",
				scope: { id, status: "complete", rowCount: 1 },
				rows: [{ activity_line_item_id: "lent_1" }],
			});
		} finally {
			await app.close();
		}
	});

	it("labels unfinished exports partial and refuses inconsistent stored counts", async () => {
		const run = await startActivityRun(pool, range, "test_key");
		const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
			Response.json({
				activity_line_items: [
					{
						activity_line_item_id: "lent_1",
						amount: -9000,
						bank_account_id: "bacc_test",
						running_balance: 991000,
						settlement_date: "2026-12-20T00:00:00Z",
						transaction_id: range.transferId,
						type: "ACH",
					},
				],
				currency_code: "USD",
				has_more: true,
			}),
		);
		await advanceActivityRun(pool, run.id, "test_key", fetcher);
		const app = buildApp(pool, {
			bankMode: "column",
			localEvidenceTools: true,
			columnApiKey: "test_key",
		});
		try {
			const partial = await app.inject({
				method: "GET",
				url: `/api/column/activity-runs/${run.id}/export`,
			});
			expect(partial.json()).toMatchObject({
				completeness: "partial",
				scope: { status: "ready", rowCount: 1 },
			});
			await pool.query(
				"UPDATE column_activity_runs SET row_count=2 WHERE id=$1",
				[run.id],
			);
			const inconsistent = await app.inject({
				method: "GET",
				url: `/api/column/activity-runs/${run.id}/export`,
			});
			expect(inconsistent.statusCode).toBe(400);
			expect(inconsistent.json().error).toContain("count is inconsistent");
		} finally {
			await app.close();
		}
	});

	it("keeps its cursor and prior page if an activity page repeats", async () => {
		const run = await startActivityRun(pool, range, "test_key");
		const entry = {
			activity_line_item_id: "lent_1",
			amount: -9000,
			bank_account_id: "bacc_test",
			running_balance: 991000,
			settlement_date: "2026-12-20T00:00:00Z",
			transaction_id: range.transferId,
			type: "ACH",
		};
		const fetcher = vi.fn<typeof fetch>().mockImplementation(async () =>
			Response.json({
				activity_line_items: [entry],
				currency_code: "USD",
				has_more: true,
			}),
		);
		await advanceActivityRun(pool, run.id, "test_key", fetcher);
		await expect(
			advanceActivityRun(pool, run.id, "test_key", fetcher),
		).rejects.toThrow("repeated evidence");
		expect(await getActivityRun(pool, run.id, "test_key")).toMatchObject({
			status: "ready",
			pages: 1,
			rowCount: 1,
			cursor: "lent_1",
		});
	});

	it("retries the same activity page after a failed transactional insert", async () => {
		const run = await startActivityRun(pool, range, "test_key");
		await pool.query(
			"CREATE FUNCTION fail_activity_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected crash'; END $$",
		);
		await pool.query(
			"CREATE TRIGGER fail_activity BEFORE INSERT ON column_activity_rows FOR EACH ROW EXECUTE FUNCTION fail_activity_insert()",
		);
		const entry = {
			activity_line_item_id: "lent_retry",
			amount: -9000,
			bank_account_id: "bacc_test",
			running_balance: 991000,
			settlement_date: "2026-12-20T00:00:00Z",
			transaction_id: range.transferId,
			type: "ACH",
		};
		const fetcher = vi.fn<typeof fetch>().mockImplementation(async () =>
			Response.json({
				activity_line_items: [entry],
				currency_code: "USD",
				has_more: false,
			}),
		);
		await expect(
			advanceActivityRun(pool, run.id, "test_key", fetcher),
		).rejects.toThrow("injected crash");
		expect(await getActivityRun(pool, run.id, "test_key")).toMatchObject({
			status: "ready",
			rowCount: 0,
			pages: 0,
			cursor: null,
		});
		await pool.query("DROP TRIGGER fail_activity ON column_activity_rows");
		expect(
			await advanceActivityRun(pool, run.id, "test_key", fetcher),
		).toMatchObject({ status: "complete", rowCount: 1, pages: 1 });
		expect(fetcher).toHaveBeenCalledTimes(2);
	});

	it("leases an activity page to only one concurrent fetcher", async () => {
		const run = await startActivityRun(pool, range, "test_key");
		let started = () => {};
		let release: (response: Response) => void = () => {};
		const called = new Promise<void>((resolve) => {
			started = resolve;
		});
		const response = new Promise<Response>((resolve) => {
			release = resolve;
		});
		const fetcher = vi.fn<typeof fetch>(() => {
			started();
			return response;
		});
		const first = advanceActivityRun(pool, run.id, "test_key", fetcher);
		await called;
		await expect(
			advanceActivityRun(pool, run.id, "test_key", fetcher),
		).rejects.toThrow("busy");
		release(
			Response.json({
				activity_line_items: [],
				currency_code: "USD",
				has_more: false,
			}),
		);
		expect(await first).toMatchObject({
			status: "complete",
			pages: 1,
			rowCount: 0,
		});
		expect(fetcher).toHaveBeenCalledOnce();
	});

	it("shows NOC codes and return codes for operator review without exposing account details", async () => {
		const noc = event("evt_noc", "noc", "2026-12-20T12:00:00Z");
		const payload = {
			...noc,
			data: {
				...noc.data,
				notification_of_changes: {
					change_code: "C01",
					account_number: "sensitive",
				},
				return_details: [{ return_code: "R02" }],
			},
		};
		await ingestColumnEvent(
			pool,
			Buffer.from(JSON.stringify(payload)),
			"backfill",
			"test_key",
		);
		const run = await startColumnBackfill(pool, range, "test_key");
		const state = await getColumnBackfill(pool, run.id, "test_key");
		expect(state.events[0]).toMatchObject({
			type: "ach.outgoing_transfer.noc",
			disposition: "review",
			nocChangeCode: "C01",
			returnCodes: ["R02"],
		});
		expect(JSON.stringify(state)).not.toContain("sensitive");
	});

	it("retains return evidence without posting and persists only the matching transfer", async () => {
		const run = await startLookup(
			pool,
			{ kind: "returns", ...range },
			"test_key",
		);
		const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
			Response.json({
				ach_returns: [
					{
						ach_transfer_id: range.transferId,
						created_at: "2026-12-20T12:00:00Z",
						status: "DISHONORED",
						details: [{ return_code: "R02", account_number: "secret-nested" }],
						account_number: "secret-top-level",
					},
					{
						ach_transfer_id: "acht_other",
						created_at: "2026-12-19T12:00:00Z",
						status: "COMPLETED",
						details: [],
					},
				],
				has_more: false,
			}),
		);
		const first = await advanceLookup(pool, run.id, "test_key", fetcher);
		expect(first.state).toBe("complete");
		expect(first.evidence[0]?.observed).toHaveLength(1);
		expect(JSON.stringify(first.evidence)).not.toContain("secret-");
		expect((await getLookup(pool, run.id, "test_key")).pages).toBe(1);
		expect(
			(
				await pool.query("SELECT status FROM payout_attempts WHERE id=$1", [
					attemptId,
				])
			).rows[0]?.status,
		).toBe("submitted");
	});

	it("refuses a different sandbox key before any evidence request", async () => {
		await expect(
			startColumnBackfill(pool, range, "test_other"),
		).rejects.toThrow("matching sandbox credential");
		await expect(
			startLookup(pool, { kind: "returns", ...range }, "test_other"),
		).rejects.toThrow("matching sandbox credential");
	});

	it("quarantines a queued replacement when return lookup finds a dispute", async () => {
		await resolvePayoutAttempt(
			pool,
			attemptId,
			"settled",
			undefined,
			true,
			"column",
		);
		await resolvePayoutAttempt(
			pool,
			attemptId,
			"returned",
			"R02",
			true,
			"column",
		);
		const obligation = await pool.query<{ obligation_id: string }>(
			"SELECT obligation_id FROM payout_attempts WHERE id=$1",
			[attemptId],
		);
		const replacement = await createPayoutBatch(pool, [
			obligation.rows[0]?.obligation_id ?? "",
		]);
		const run = await startLookup(
			pool,
			{ kind: "returns", ...range },
			"test_key",
		);
		const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
			Response.json({
				ach_returns: [
					{
						ach_transfer_id: range.transferId,
						created_at: "2026-12-20T12:00:00Z",
						status: "CONTESTED",
						details: [{ return_code: "R02" }],
					},
				],
				has_more: false,
			}),
		);
		const evidence = await advanceLookup(pool, run.id, "test_key", fetcher);
		expect(evidence.reviewReason).toContain("manual review");
		const payout = vi.fn<typeof fetch>();
		await submitPayoutBatch(pool, replacement.id, {
			mode: "column",
			columnApiKey: "test_key",
			columnBankAccountId: "bacc_test",
			fetcher: payout,
		});
		expect(payout).not.toHaveBeenCalled();
		expect(
			(
				await pool.query("SELECT status FROM payout_attempts WHERE id=$1", [
					replacement.attempts[0]?.id,
				])
			).rows[0]?.status,
		).toBe("queued");
	});

	it("keeps delivery history uncertain when the provider omits pagination evidence", async () => {
		await ingestColumnEvent(
			pool,
			Buffer.from(
				JSON.stringify(
					event("evt_delivery", "initiated", "2026-12-20T12:00:00Z"),
				),
			),
			"backfill",
			"test_key",
		);
		const run = await startLookup(
			pool,
			{
				kind: "deliveries",
				transferId: range.transferId,
				eventId: "evt_delivery",
			},
			"test_key",
		);
		const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
			Response.json({
				webhook_deliveries: [
					{
						event: { id: "evt_delivery" },
						status: "SUCCEEDED",
						scheduled_at: "2026-12-20T12:01:00Z",
					},
				],
			}),
		);
		const result = await advanceLookup(pool, run.id, "test_key", fetcher);
		expect(result.state).toBe("uncertain");
		expect(result.evidence[0]?.observed).toHaveLength(1);
		expect(String(fetcher.mock.calls[0]?.[0])).toContain(
			"/webhook-deliveries/event/evt_delivery",
		);
		expect(String(fetcher.mock.calls[0]?.[0])).not.toContain("?");
		await expect(
			advanceLookup(pool, run.id, "test_other", fetcher),
		).rejects.toThrow();
		expect(fetcher).toHaveBeenCalledOnce();
	});

	it("treats an unrelated first return page without a cursor as inconclusive", async () => {
		const run = await startLookup(
			pool,
			{ kind: "returns", ...range },
			"test_key",
		);
		const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
			Response.json({
				ach_returns: [
					{
						ach_transfer_id: "acht_other",
						created_at: "2026-12-20T12:00:00Z",
						status: "COMPLETED",
						details: [],
					},
				],
				has_more: true,
			}),
		);
		const result = await advanceLookup(pool, run.id, "test_key", fetcher);
		expect(result.state).toBe("uncertain");
		expect(result.reason).toContain("review manually");
		expect(result.evidence[0]?.observed).toEqual([]);
		expect(result.reviewReason).toContain("incomplete");
		await expect(
			resolvePayoutAttempt(
				pool,
				attemptId,
				"settled",
				undefined,
				true,
				"column",
			),
		).rejects.toThrow("manual review");
		const state = await pool.query(
			"SELECT status FROM payout_attempts WHERE id=$1",
			[attemptId],
		);
		expect(state.rows[0]?.status).toBe("submitted");
		const journals = await pool.query(
			"SELECT count(*)::int AS count FROM ledger_journals WHERE source_id=$1 AND source_type IN ('payout_settled','payout_returned')",
			[attemptId],
		);
		expect(journals.rows[0]?.count).toBe(0);
	});

	it("exposes a saved return lookup through the local API", async () => {
		const fetcher = vi
			.fn<typeof fetch>()
			.mockResolvedValue(Response.json({ ach_returns: [], has_more: false }));
		const app = buildApp(pool, {
			bankMode: "column",
			columnApiKey: "test_key",
			columnFetcher: fetcher,
		});
		try {
			const started = await app.inject({
				method: "POST",
				url: "/api/column/lookups",
				payload: { kind: "returns", ...range },
			});
			expect(started.statusCode).toBe(201);
			const id = started.json().id;
			const fetched = await app.inject({
				method: "POST",
				url: `/api/column/lookups/${id}/advance`,
			});
			expect(fetched.statusCode).toBe(200);
			expect(fetched.json()).toMatchObject({ state: "complete", pages: 1 });
			const saved = await app.inject({
				method: "GET",
				url: `/api/column/lookups/${id}`,
			});
			expect(saved.json()).toMatchObject({ id, state: "complete", pages: 1 });
			expect(fetcher).toHaveBeenCalledOnce();
		} finally {
			await app.close();
		}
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
