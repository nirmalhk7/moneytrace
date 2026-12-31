import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildApp } from "../src/app";
import { migrate } from "../src/database/migrate";
import { approveJob, createDraftJob } from "../src/jobs/store";
import { createPayoutBatch } from "../src/payouts/store";
import { submitPayoutBatch } from "../src/payouts/submissions";
import { createIsolatedTestPool } from "./test-pool";

let pool: Pool;
let app: FastifyInstance;
let cleanup: () => Promise<void>;
let providerCalls = 0;

describe("settlement reconciliation API", () => {
	beforeAll(async () => {
		const isolated = await createIsolatedTestPool();
		pool = isolated.pool;
		cleanup = isolated.cleanup;
		await migrate(pool);
		app = buildApp(pool, {
			bankMode: "replay",
			columnFetcher: async () => {
				providerCalls += 1;
				return new Response("{}", { status: 200 });
			},
		});
		await app.ready();
	});

	async function prepareMissingLedgerReport(
		reportId: string,
		rows: readonly {
			transaction_type: string;
			available_amount: number;
		}[],
	): Promise<{ attemptId: string; transferId: string; obligationId: string }> {
		const job = await createDraftJob(pool, {
			title: `Ledger repair fixture ${reportId}`,
			gross: 2750n,
			platformFee: 250n,
			allocations: [{ contractorId: "contractor_mara", amount: 2500n }],
		});
		await approveJob(pool, job.id);
		const obligation = await pool.query<{ id: string }>(
			"SELECT id FROM obligations WHERE job_id = $1",
			[job.id],
		);
		const simulated = await app.inject({
			method: "POST",
			url: "/api/replay/missing-ledger",
			payload: { obligationId: obligation.rows[0]?.id },
		});
		const { attemptId, providerTransferId: transferId } = simulated.json() as {
			attemptId: string;
			providerTransferId: string;
		};
		await app.inject({
			method: "POST",
			url: "/api/reconciliation/reports",
			payload: {
				reportId,
				rows: rows.map((row, index) => ({
					effective_at: `2026-10-27T16:1${index}:00Z`,
					bank_account_id: "bacc_demo",
					transaction_id: transferId,
					currency: "USD",
					...row,
				})),
			},
		});
		return {
			attemptId,
			transferId,
			obligationId: obligation.rows[0]?.id ?? "",
		};
	}

	async function expectRejectedLedgerRepair(
		reportId: string,
		rows: readonly {
			transaction_type: string;
			available_amount: number;
		}[],
	): Promise<void> {
		const { attemptId } = await prepareMissingLedgerReport(reportId, rows);
		const repair = await app.inject({
			method: "POST",
			url: "/api/reconciliation/repairs",
			payload: { reportId, rowNumber: 1 },
		});
		const journals = await pool.query(
			"SELECT id FROM ledger_journals WHERE source_id = $1",
			[attemptId],
		);

		expect(repair.statusCode).toBe(400);
		expect(journals.rowCount).toBe(0);
	}

	afterAll(async () => {
		await app.close();
		await cleanup();
	});

	it("validates raw report cents, calendar dates and identifiers before importing", async () => {
		const row = {
			effective_at: "2028-02-29T12:00:00-05:00",
			bank_account_id: "bacc_synthetic",
			transaction_id: "acht_synthetic",
			transaction_type: "ach.outgoing_transfer.settled",
			currency: "USD",
			available_amount: "-9000",
		};
		const upload = (
			reportId: string,
			patch: Partial<typeof row>,
			cents?: string,
		) => {
			const json = JSON.stringify({ reportId, rows: [{ ...row, ...patch }] });
			return app.inject({
				method: "POST",
				url: "/api/reconciliation/reports",
				headers: { "content-type": "application/json" },
				payload: cents ? json.replace('"-9000"', cents) : json,
			});
		};
		const reportId = "raw-cents-control";
		expect((await upload(reportId, {}, "-9000.0000000000001")).statusCode).toBe(
			400,
		);
		expect(
			(await upload(reportId, { effective_at: "2026-02-29T12:00:00Z" }))
				.statusCode,
		).toBe(400);
		for (const field of [
			"bank_account_id",
			"transaction_id",
			"transaction_type",
		]) {
			expect((await upload(reportId, { [field]: " \t" })).statusCode).toBe(400);
		}
		expect((await upload(reportId, {}, "-9000")).statusCode).toBe(201);
		expect((await upload(reportId, {}, "-9.000e3")).json()).toEqual({
			reportId,
			importedRows: 0,
		});
		expect(
			(await upload("quoted-cents", { available_amount: "-9007199254740993" }))
				.statusCode,
		).toBe(201);
		const { rows } = (
			await app.inject("/api/reconciliation?reportId=quoted-cents")
		).json();
		expect(rows).toMatchObject([{ amountMinor: "-9007199254740993" }]);
	});

	it("imports a Column report once and links known and untracked transactions", async () => {
		const job = await createDraftJob(pool, {
			title: "Report match fixture",
			gross: 30000n,
			platformFee: 3000n,
			allocations: [{ contractorId: "contractor_mara", amount: 27000n }],
		});
		await approveJob(pool, job.id);
		const obligation = await pool.query<{ id: string }>(
			"SELECT id FROM obligations WHERE job_id = $1",
			[job.id],
		);
		const batch = await createPayoutBatch(pool, [obligation.rows[0]?.id ?? ""]);
		await pool.query(
			`UPDATE payout_attempts SET status = 'settled', provider_transfer_id = $2
			 WHERE id = $1`,
			[batch.attempts[0]?.id, `acht_${batch.attempts[0]?.id}`],
		);
		const transferId = `acht_${batch.attempts[0]?.id}`;
		const rows = [
			{
				effective_at: "2026-10-27T16:10:00Z",
				bank_account_id: "bacc_demo",
				transaction_id: transferId,
				transaction_type: "ach.outgoing_transfer.settled",
				currency: "USD",
				available_amount: -27000,
			},
			{
				effective_at: "2026-10-27T16:11:00Z",
				bank_account_id: "bacc_demo",
				transaction_id: "acht_external_1",
				transaction_type: "ach.incoming_transfer.settled",
				currency: "USD",
				available_amount: 9000,
			},
		];
		const payload = { reportId: "report_demo_1", rows };

		const imported = await app.inject({
			method: "POST",
			url: "/api/reconciliation/reports",
			payload,
		});
		const repeated = await app.inject({
			method: "POST",
			url: "/api/reconciliation/reports",
			payload,
		});
		const reconciliation = await app.inject({
			method: "GET",
			url: "/api/reconciliation?reportId=report_demo_1",
		});

		expect(imported.statusCode).toBe(201);
		expect(imported.json().importedRows).toBe(2);
		expect(repeated.statusCode).toBe(200);
		expect(repeated.json().importedRows).toBe(0);
		expect(reconciliation.statusCode).toBe(200);
		expect(reconciliation.json().findings).toEqual(
			expect.arrayContaining([
				{
					transactionId: "acht_external_1",
					classification: "untracked_transaction",
					observedAmountMinor: "9000",
				},
				expect.objectContaining({
					transactionId: transferId,
					classification: "missing_ledger_entry",
					expectedAmountMinor: "27000",
					observedAmountMinor: "-27000",
				}),
			]),
		);
		expect(reconciliation.json().reports).toEqual([
			{ reportId: "report_demo_1", rowCount: 2 },
		]);
	});

	it("preserves exact evidence and row order across concurrent batch imports", async () => {
		const reportId = "report_order";
		const rows = ["-9007199254740993", "9007199254740993"].map(
			(available_amount) => ({
				effective_at: "2026-10-27T16:10:00-05:00",
				bank_account_id: "bacc_order",
				transaction_id: "acht_repeat",
				transaction_type: "ach.outgoing_transfer.settled",
				currency: "USD",
				available_amount,
			}),
		);
		const submit = (items: typeof rows) =>
			app.inject({
				method: "POST",
				url: "/api/reconciliation/reports",
				payload: { reportId, rows: items },
			});

		const invalid = rows.map((row, index) =>
			index === 1 ? { ...row, available_amount: "9223372036854775808" } : row,
		);
		expect((await submit(invalid)).statusCode).toBe(400);
		const results = await Promise.all([submit(rows), submit(rows)]);
		expect(results.map((result) => result.statusCode).sort()).toEqual([
			200, 201,
		]);
		expect((await submit([...rows].reverse())).statusCode).toBe(400);

		const stored = await pool.query<{ payload: unknown; amount: string }>(
			`SELECT payload, amount_minor::text AS amount FROM settlement_reports
			 WHERE report_id = $1 ORDER BY row_number`,
			[reportId],
		);
		expect(stored.rows).toEqual(
			rows.map((payload) => ({ payload, amount: payload.available_amount })),
		);
	});

	it("rejects reuse of one report row number with different evidence", async () => {
		const first = await app.inject({
			method: "POST",
			url: "/api/reconciliation/reports",
			payload: {
				reportId: "report_conflict",
				rows: [
					{
						effective_at: "2026-10-27T16:10:00Z",
						bank_account_id: "bacc_demo",
						transaction_id: "acht_one",
						transaction_type: "ach.outgoing_transfer.settled",
						currency: "USD",
						available_amount: -1000,
					},
				],
			},
		});
		const conflicting = await app.inject({
			method: "POST",
			url: "/api/reconciliation/reports",
			payload: {
				reportId: "report_conflict",
				rows: [
					{
						effective_at: "2026-10-27T16:10:00Z",
						bank_account_id: "bacc_demo",
						transaction_id: "acht_one",
						transaction_type: "ach.outgoing_transfer.settled",
						currency: "USD",
						available_amount: -2000,
					},
				],
			},
		});

		expect(first.statusCode).toBe(201);
		expect(conflicting.statusCode).toBe(400);
		expect(conflicting.json().error).toContain(
			"Settlement report ID already exists with different row data.",
		);
	});

	it("deduplicates replay webhook deliveries by event ID", async () => {
		const event = {
			eventId: "evt_replay_duplicate_1",
			eventType: "ach.outgoing_transfer.settled",
			transferId: "acht_replay_demo_1",
			payload: { status: "settled" },
		};
		const first = await app.inject({
			method: "POST",
			url: "/api/replay/events",
			payload: event,
		});
		const duplicate = await app.inject({
			method: "POST",
			url: "/api/replay/events",
			payload: event,
		});
		const stored = await pool.query<{ count: string }>(
			"SELECT count(*)::text AS count FROM event_inbox WHERE event_id = $1",
			[event.eventId],
		);

		expect(first.statusCode).toBe(202);
		expect(first.json()).toEqual({ received: true, duplicate: false });
		expect(duplicate.statusCode).toBe(200);
		expect(duplicate.json()).toEqual({ received: false, duplicate: true });
		expect(stored.rows[0]?.count).toBe("1");
	});

	it("rejects truncated and extended reports under an existing report ID", async () => {
		const row = {
			effective_at: "2026-10-27T16:10:00Z",
			bank_account_id: "bacc_demo",
			transaction_id: "acht_first",
			transaction_type: "ach.outgoing_transfer.settled",
			currency: "USD",
			available_amount: -1000,
		};
		const rows = [row, { ...row, transaction_id: "acht_second" }];
		const reportId = "report_exact_row_count";
		const upload = (reportRows: typeof rows) =>
			app.inject({
				method: "POST",
				url: "/api/reconciliation/reports",
				payload: { reportId, rows: reportRows },
			});

		expect((await upload(rows)).statusCode).toBe(201);
		const variants = await Promise.all([
			upload([row]),
			upload([...rows, { ...row, transaction_id: "acht_third" }]),
		]);
		const original = await upload(rows);
		const inspection = await app.inject({
			method: "GET",
			url: `/api/reconciliation?reportId=${reportId}`,
		});

		expect(variants.map((result) => result.statusCode)).toEqual([400, 400]);
		expect(original.json()).toMatchObject({ importedRows: 0 });
		expect(inspection.json().reports).toEqual([{ reportId, rowCount: 2 }]);
	});

	it("recovers a simulated lost response on the original payout attempt", async () => {
		const job = await createDraftJob(pool, {
			title: "Lost response recovery fixture",
			gross: 2750n,
			platformFee: 250n,
			allocations: [{ contractorId: "contractor_mara", amount: 2500n }],
		});
		await approveJob(pool, job.id);
		const obligation = await pool.query<{ id: string }>(
			"SELECT id FROM obligations WHERE job_id = $1",
			[job.id],
		);
		const simulated = await app.inject({
			method: "POST",
			url: "/api/replay/lost-response",
			payload: { obligationId: obligation.rows[0]?.id },
		});
		const recovered = await app.inject({
			method: "POST",
			url: `/api/payout-attempts/${simulated.json().attemptId}/recover`,
		});
		const attempt = await pool.query<{
			status: string;
			provider_transfer_id: string;
			idempotency_key: string;
		}>(
			"SELECT status, provider_transfer_id, idempotency_key FROM payout_attempts WHERE id = $1",
			[simulated.json().attemptId],
		);
		const journals = await pool.query<{ count: string }>(
			"SELECT count(*)::text AS count FROM ledger_journals WHERE source_type = 'payout_submitted' AND source_id = $1",
			[simulated.json().attemptId],
		);
		const overview = await app.inject({ method: "GET", url: "/api/overview" });

		expect(simulated.statusCode).toBe(201);
		expect(recovered.statusCode).toBe(200);
		expect(recovered.json().status).toBe("submitted");
		expect(attempt.rows[0]).toMatchObject({
			status: "submitted",
			provider_transfer_id: `replay_${simulated.json().attemptId}`,
		});
		expect(attempt.rows[0]?.idempotency_key).toBeTruthy();
		expect(journals.rows[0]?.count).toBe("1");
		expect(overview.json().obligations).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					latestAttemptId: simulated.json().attemptId,
					latestAttemptStatus: "submitted",
					latestError: null,
				}),
			]),
		);
	});

	it("classifies matched, returned, mismatched, and duplicate report rows", async () => {
		async function createReplayPayout(
			title: string,
			amount: bigint,
			outcome: "settled" | "returned",
		): Promise<string> {
			const job = await createDraftJob(pool, {
				title,
				gross: amount + 100n,
				platformFee: 100n,
				allocations: [{ contractorId: "contractor_mara", amount }],
			});
			await approveJob(pool, job.id);
			const obligation = await pool.query<{ id: string }>(
				"SELECT id FROM obligations WHERE job_id = $1",
				[job.id],
			);
			const batch = await createPayoutBatch(pool, [
				obligation.rows[0]?.id ?? "",
			]);
			await submitPayoutBatch(pool, batch.id, { mode: "replay", outcome });
			return `replay_${batch.attempts[0]?.id}`;
		}

		const matchedId = await createReplayPayout(
			"Report matched payout",
			2500n,
			"settled",
		);
		const returnedId = await createReplayPayout(
			"Report returned payout",
			1500n,
			"returned",
		);
		const mismatchId = await createReplayPayout(
			"Report mismatch payout",
			2000n,
			"settled",
		);
		const reportRows = [
			{
				effective_at: "2026-10-27T16:10:00Z",
				bank_account_id: "bacc_demo",
				transaction_id: matchedId,
				transaction_type: "ach.outgoing_transfer.settled",
				currency: "USD",
				available_amount: -2500,
			},
			{
				effective_at: "2026-10-27T16:11:00Z",
				bank_account_id: "bacc_demo",
				transaction_id: returnedId,
				transaction_type: "ach.outgoing_transfer.returned",
				currency: "USD",
				available_amount: -1500,
			},
			{
				effective_at: "2026-10-27T16:12:00Z",
				bank_account_id: "bacc_demo",
				transaction_id: mismatchId,
				transaction_type: "ach.outgoing_transfer.settled",
				currency: "USD",
				available_amount: 2000,
			},
			{
				effective_at: "2026-10-27T16:13:00Z",
				bank_account_id: "bacc_demo",
				transaction_id: "acht_duplicate_1",
				transaction_type: "ach.incoming_transfer.settled",
				currency: "USD",
				available_amount: 500,
			},
			{
				effective_at: "2026-10-27T16:13:00Z",
				bank_account_id: "bacc_demo",
				transaction_id: "acht_duplicate_1",
				transaction_type: "ach.incoming_transfer.settled",
				currency: "USD",
				available_amount: 500,
			},
		];
		await app.inject({
			method: "POST",
			url: "/api/reconciliation/reports",
			payload: { reportId: "report_classifications", rows: reportRows },
		});
		const result = await app.inject({
			method: "GET",
			url: "/api/reconciliation?reportId=report_classifications",
		});
		const classifications = result
			.json()
			.findings.map(
				(finding: { classification: string }) => finding.classification,
			);

		expect(classifications).toEqual(
			expect.arrayContaining([
				"matched",
				"returned",
				"amount_mismatch",
				"duplicate_report_transaction",
				"untracked_transaction",
			]),
		);
	});

	it("simulates a provider settlement without a ledger journal for reconciliation", async () => {
		const job = await createDraftJob(pool, {
			title: "Missing ledger fixture",
			gross: 2750n,
			platformFee: 250n,
			allocations: [{ contractorId: "contractor_mara", amount: 2500n }],
		});
		await approveJob(pool, job.id);
		const obligation = await pool.query<{ id: string }>(
			"SELECT id FROM obligations WHERE job_id = $1",
			[job.id],
		);
		const simulated = await app.inject({
			method: "POST",
			url: "/api/replay/missing-ledger",
			payload: { obligationId: obligation.rows[0]?.id },
		});
		const attemptId = simulated.json().attemptId as string;
		const transferId = simulated.json().providerTransferId as string;
		const journal = await pool.query(
			"SELECT id FROM ledger_journals WHERE source_id = $1",
			[attemptId],
		);
		await app.inject({
			method: "POST",
			url: "/api/reconciliation/reports",
			payload: {
				reportId: "report_missing_ledger_scenario",
				rows: [
					{
						effective_at: "2026-10-27T16:10:00Z",
						bank_account_id: "bacc_demo",
						transaction_id: transferId,
						transaction_type: "ach.outgoing_transfer.settled",
						currency: "USD",
						available_amount: -2500,
					},
				],
			},
		});
		const result = await app.inject({
			method: "GET",
			url: "/api/reconciliation?reportId=report_missing_ledger_scenario",
		});

		expect(simulated.statusCode).toBe(201);
		expect(journal.rowCount).toBe(0);
		expect(result.json().findings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					transactionId: transferId,
					classification: "missing_ledger_entry",
				}),
			]),
		);
	});

	it("rebuilds a missing settlement ledger posting once without another payout", async () => {
		const { attemptId, transferId, obligationId } =
			await prepareMissingLedgerReport("report_repair_success", [
				{
					transaction_type: "ach.outgoing_transfer.settled",
					available_amount: -2500,
				},
			]);
		const bankCashBefore = await pool.query<{ balance: string }>(
			"SELECT sum(debit_minor - credit_minor)::text AS balance FROM ledger_entries WHERE account = 'bank_cash'",
		);
		const repairs = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/reconciliation/repairs",
				payload: { reportId: "report_repair_success", rowNumber: 1 },
			}),
			app.inject({
				method: "POST",
				url: "/api/reconciliation/repairs",
				payload: { reportId: "report_repair_success", rowNumber: 1 },
			}),
		]);
		const journals = await pool.query<{ source_type: string; count: string }>(
			`SELECT source_type, count(*)::text AS count FROM ledger_journals
			 WHERE source_id = $1 GROUP BY source_type ORDER BY source_type`,
			[attemptId],
		);
		const bankCashAfter = await pool.query<{ balance: string }>(
			"SELECT sum(debit_minor - credit_minor)::text AS balance FROM ledger_entries WHERE account = 'bank_cash'",
		);
		const attemptCount = await pool.query<{ count: string }>(
			"SELECT count(*)::text AS count FROM payout_attempts WHERE obligation_id = $1",
			[obligationId],
		);
		const reconciliation = await app.inject({
			method: "GET",
			url: "/api/reconciliation?reportId=report_repair_success",
		});

		expect(repairs.map((repair) => repair.statusCode)).toEqual([200, 200]);
		expect(repairs.map((repair) => repair.json().repaired).sort()).toEqual([
			false,
			true,
		]);
		expect(repairs.find((repair) => repair.json().repaired)?.json()).toEqual({
			repaired: true,
			transferId,
		});
		expect(repairs.find((repair) => !repair.json().repaired)?.json()).toEqual({
			repaired: false,
			alreadyRepaired: true,
			transferId,
		});
		expect(journals.rows).toEqual([
			{ source_type: "payout_settled", count: "1" },
			{ source_type: "payout_submitted", count: "1" },
		]);
		expect(
			BigInt(bankCashBefore.rows[0]?.balance ?? "0") -
				BigInt(bankCashAfter.rows[0]?.balance ?? "0"),
		).toBe(2500n);
		expect(attemptCount.rows[0]?.count).toBe("1");
		expect(providerCalls).toBe(0);
		expect(reconciliation.json().findings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					transactionId: transferId,
					classification: "matched",
				}),
			]),
		);
	});

	it("rejects ledger repair when report amount differs from payout", async () => {
		await expectRejectedLedgerRepair("report_repair_wrong_amount", [
			{
				transaction_type: "ach.outgoing_transfer.settled",
				available_amount: -2499,
			},
		]);
	});

	it("repairs and refreshes a batch with one available connection", async () => {
		const reportId = "report_repair_single_connection";
		const { attemptId } = await prepareMissingLedgerReport(reportId, [
			{
				transaction_type: "ach.outgoing_transfer.settled",
				available_amount: -2500,
			},
		]);
		const limitedPool = new Pool({
			...pool.options,
			max: 1,
			connectionTimeoutMillis: 500,
		});
		const limitedApp = buildApp(limitedPool, { bankMode: "replay" });
		try {
			const repairRequest = {
				method: "POST",
				url: "/api/reconciliation/repairs",
				payload: { reportId, rowNumber: 1 },
			} as const;
			const original = await limitedApp.inject(repairRequest);
			const repeated = await limitedApp.inject(repairRequest);
			const batch = await limitedPool.query(
				`SELECT pb.status FROM payout_batches pb
				 JOIN payout_attempts pa ON pa.batch_id = pb.id WHERE pa.id = $1`,
				[attemptId],
			);

			expect(original.statusCode).toBe(200);
			expect(original.json()).toMatchObject({ repaired: true });
			expect(repeated.statusCode).toBe(200);
			expect(repeated.json()).toMatchObject({ alreadyRepaired: true });
			expect(batch.rows).toEqual([{ status: "completed" }]);
		} finally {
			await limitedApp.close();
			await limitedPool.end();
		}
	});

	it("rebuilds the settlement posting when the app still marks the payout submitted", async () => {
		const job = await createDraftJob(pool, {
			title: "Stale settlement state fixture",
			gross: 2750n,
			platformFee: 250n,
			allocations: [{ contractorId: "contractor_mara", amount: 2500n }],
		});
		await approveJob(pool, job.id);
		const obligation = await pool.query<{ id: string }>(
			"SELECT id FROM obligations WHERE job_id = $1",
			[job.id],
		);
		const obligationId = obligation.rows[0]?.id ?? "";
		const batch = await createPayoutBatch(pool, [obligationId]);
		const attemptId = batch.attempts[0]?.id ?? "";
		const transferId = `replay_${attemptId}`;
		await submitPayoutBatch(pool, batch.id, { mode: "replay" });
		await app.inject({
			method: "POST",
			url: "/api/reconciliation/reports",
			payload: {
				reportId: "report_stale_settlement_state",
				rows: [
					{
						effective_at: "2026-10-27T16:10:00Z",
						bank_account_id: "bacc_demo",
						transaction_id: transferId,
						transaction_type: "ach.outgoing_transfer.settled",
						currency: "USD",
						available_amount: -2500,
					},
				],
			},
		});
		const before = await pool.query<{ balance: string }>(
			"SELECT sum(debit_minor - credit_minor)::text AS balance FROM ledger_entries WHERE account = 'bank_cash'",
		);
		const findings = await app.inject({
			method: "GET",
			url: "/api/reconciliation?reportId=report_stale_settlement_state",
		});
		const repair = await app.inject({
			method: "POST",
			url: "/api/reconciliation/repairs",
			payload: {
				reportId: "report_stale_settlement_state",
				rowNumber: 1,
			},
		});
		const attempt = await pool.query<{ status: string }>(
			"SELECT status FROM payout_attempts WHERE id = $1",
			[attemptId],
		);
		const settlementJournal = await pool.query(
			`SELECT id FROM ledger_journals
			 WHERE source_type = 'payout_settled' AND source_id = $1`,
			[attemptId],
		);
		const after = await pool.query<{ balance: string }>(
			"SELECT sum(debit_minor - credit_minor)::text AS balance FROM ledger_entries WHERE account = 'bank_cash'",
		);
		const attempts = await pool.query<{ count: string }>(
			"SELECT count(*)::text AS count FROM payout_attempts WHERE obligation_id = $1",
			[obligationId],
		);

		expect(
			findings
				.json()
				.findings.find(
					(finding: { transactionId: string }) =>
						finding.transactionId === transferId,
				).classification,
		).toBe("missing_ledger_entry");
		expect(repair.statusCode).toBe(200);
		expect(attempt.rows[0]?.status).toBe("settled");
		expect(settlementJournal.rowCount).toBe(1);
		expect(
			BigInt(before.rows[0]?.balance ?? "0") -
				BigInt(after.rows[0]?.balance ?? "0"),
		).toBe(2500n);
		expect(attempts.rows[0]?.count).toBe("1");
	});

	it("rejects ledger repair when the report contains duplicate transfer rows", async () => {
		await expectRejectedLedgerRepair("report_repair_duplicate", [
			{
				transaction_type: "ach.outgoing_transfer.settled",
				available_amount: -2500,
			},
			{
				transaction_type: "ach.outgoing_transfer.settled",
				available_amount: -2500,
			},
		]);
	});

	it.each([
		[-2500, 2500],
		[2500, -2500],
	])(
		"flags conflicting duplicate settlements (%i, %i) in either order",
		async (first, second) => {
			const reportId = `conflict_${first}`;
			const { transferId } = await prepareMissingLedgerReport(
				reportId,
				[first, second].map((available_amount) => ({
					transaction_type: "ach.outgoing_transfer.settled",
					available_amount,
				})),
			);
			const result = await app.inject({
				method: "GET",
				url: `/api/reconciliation?reportId=${reportId}`,
			});
			expect(result.statusCode).toBe(200);
			expect(result.json().findings).toEqual(
				expect.arrayContaining([
					{
						transactionId: transferId,
						classification: "duplicate_report_transaction",
						duplicateCount: 2,
					},
					{
						transactionId: transferId,
						classification: "amount_mismatch",
						expectedAmountMinor: "2500",
						observedAmountMinor: "2500",
					},
				]),
			);
		},
	);

	it("rechecks a stale repair after a conflicting report arrives", async () => {
		const reportId = "initial_settlement";
		const transaction_type = "ach.outgoing_transfer.settled";
		const { transferId, attemptId } = await prepareMissingLedgerReport(
			reportId,
			[{ transaction_type, available_amount: -2500 }],
		);
		const upload = await app.inject({
			method: "POST",
			url: "/api/reconciliation/reports",
			payload: {
				reportId: "later_settlement",
				rows: [
					{
						effective_at: "2026-10-27T16:11:00Z",
						bank_account_id: "bacc_demo",
						transaction_id: transferId,
						transaction_type,
						currency: "USD",
						available_amount: -2400,
					},
				],
			},
		});
		expect(upload.statusCode).toBe(201);
		const repair = await app.inject({
			method: "POST",
			url: "/api/reconciliation/repairs",
			payload: { reportId, rowNumber: 1 },
		});
		const journals = await pool.query(
			"SELECT id FROM ledger_journals WHERE source_id = $1",
			[attemptId],
		);
		expect({ status: repair.statusCode, journals: journals.rowCount }).toEqual({
			status: 400,
			journals: 0,
		});
	});

	it("rejects ledger repair for a returned transfer", async () => {
		await expectRejectedLedgerRepair("report_repair_returned", [
			{
				transaction_type: "ach.outgoing_transfer.returned",
				available_amount: -2500,
			},
		]);
	});
});
