import { createHmac } from "node:crypto";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AppConfig, buildApp } from "../src/app";
import { migrate } from "../src/database/migrate";
import { approveJob, createDraftJob } from "../src/jobs/store";
import { createPayoutBatch } from "../src/payouts/store";
import { submitPayoutBatch } from "../src/payouts/submissions";
import { syncPayoutBatch } from "../src/payouts/sync";
import { repairSettledPayoutLedger } from "../src/reconciliation/repairs";
import { importSettlementReport } from "../src/reconciliation/store";
import { createIsolatedTestPool } from "./test-pool";

const secret = "test-webhook-secret-not-real";
const endpoint = "whnd_test";
let pool: Pool;
let cleanup: () => Promise<void>;
let attemptId: string;
let obligationId: string;
let batchId: string;
const config: AppConfig = {
	bankMode: "column",
	columnApiKey: "test_key",
	columnBankAccountId: "bacc_test",
	columnWebhookSecret: secret,
	columnWebhookEndpointId: endpoint,
};

function event(id: string, state: string, extra: Record<string, unknown> = {}) {
	return {
		id,
		type: `ach.outgoing_transfer.${state}`,
		created_at:
			state === "returned" ? "2026-12-21T12:00:00Z" : "2026-12-20T12:00:00Z",
		data: {
			id: "acht_webhook",
			bank_account_id: "bacc_test",
			amount: 9000,
			type: "CREDIT",
			currency_code: "USD",
			...extra,
		},
	};
}
function headers(raw: string) {
	return {
		"content-type": "application/json",
		"webhook-endpoint-id": endpoint,
		"column-signature": createHmac("sha256", secret).update(raw).digest("hex"),
	};
}

describe("signed Column webhook boundary", () => {
	beforeEach(async () => {
		const isolated = await createIsolatedTestPool();
		pool = isolated.pool;
		cleanup = isolated.cleanup;
		await migrate(pool);
		await pool.query(
			"UPDATE contractors SET column_counterparty_id = 'cpty_demo' WHERE id = 'contractor_mara'",
		);
		const job = await createDraftJob(pool, {
			title: "Webhook fixture",
			gross: 10000n,
			platformFee: 1000n,
			allocations: [{ contractorId: "contractor_mara", amount: 9000n }],
		});
		await approveJob(pool, job.id);
		const obligations = await pool.query<{ id: string }>(
			"SELECT id FROM obligations WHERE job_id = $1",
			[job.id],
		);
		obligationId = obligations.rows[0]?.id ?? "";
		const batch = await createPayoutBatch(pool, [obligationId]);
		batchId = batch.id;
		attemptId = batch.attempts[0]?.id ?? "";
		const fetcher = vi
			.fn<typeof fetch>()
			.mockResolvedValue(
				Response.json(
					{ id: "acht_webhook", status: "initiated" },
					{ status: 201 },
				),
			);
		await submitPayoutBatch(pool, batch.id, {
			mode: "column",
			columnApiKey: "test_key",
			columnBankAccountId: "bacc_test",
			fetcher,
		});
	});
	afterEach(async () => {
		await cleanup();
	});

	it("does not apply or store a signed event under another sandbox credential", async () => {
		const app = buildApp(pool, { ...config, columnApiKey: "test_other" });
		try {
			const raw = JSON.stringify(event("evt_wrong_scope", "settled"));
			const response = await app.inject({
				method: "POST",
				url: "/api/column/webhook",
				headers: headers(raw),
				payload: raw,
			});
			expect(response.json().disposition).toBe("review");
			expect(
				(
					await pool.query(
						"SELECT 1 FROM column_event_inbox WHERE event_id=$1",
						["evt_wrong_scope"],
					)
				).rowCount,
			).toBe(0);
			expect(
				(
					await pool.query("SELECT status FROM payout_attempts WHERE id=$1", [
						attemptId,
					])
				).rows[0]?.status,
			).toBe("submitted");
		} finally {
			await app.close();
		}
	});

	it("authenticates exact raw bytes and endpoint before storing anything", async () => {
		const app = buildApp(pool, config);
		try {
			const raw = JSON.stringify(event("evt_auth", "settled"));
			const bad = await app.inject({
				method: "POST",
				url: "/api/column/webhook",
				headers: headers(raw),
				payload: `${raw} `,
			});
			expect(bad.statusCode).toBe(401);
			const wrongEndpoint = await app.inject({
				method: "POST",
				url: "/api/column/webhook",
				headers: { ...headers(raw), "webhook-endpoint-id": "other" },
				payload: raw,
			});
			expect(wrongEndpoint.statusCode).toBe(401);
			expect(
				(await pool.query("SELECT event_id FROM column_event_inbox")).rowCount,
			).toBe(0);
		} finally {
			await app.close();
		}
	});

	it("deduplicates concurrent deliveries and posts settlement and a later return once", async () => {
		const app = buildApp(pool, config);
		const send = (payload: object) => {
			const raw = JSON.stringify(payload);
			return app.inject({
				method: "POST",
				url: "/api/column/webhook",
				headers: headers(raw),
				payload: raw,
			});
		};
		try {
			const copies = await Promise.all([
				send(event("evt_settle", "settled")),
				send(event("evt_settle", "settled")),
			]);
			expect(copies.map((item) => item.statusCode)).toEqual([202, 202]);
			expect(copies.map((item) => item.json().duplicate).sort()).toEqual([
				false,
				true,
			]);
			expect((await send(event("evt_complete", "completed"))).statusCode).toBe(
				202,
			);
			expect(
				(
					await send(
						event("evt_return", "returned", {
							return_details: [{ return_code: "R06" }],
						}),
					)
				).statusCode,
			).toBe(202);
			expect(
				(await send(event("evt_late_settle", "settled"))).json().disposition,
			).toBe("ignored");
			const row = await pool.query<{
				status: string;
				return_code: string;
				obligation_status: string;
				cash: string;
				payable: string;
				returns: string;
			}>(
				`SELECT pa.status, pa.return_code, o.status AS obligation_status,
			 (SELECT sum(debit_minor-credit_minor)::text FROM ledger_entries WHERE account='bank_cash') AS cash,
			 (SELECT sum(credit_minor-debit_minor)::text FROM ledger_entries WHERE account='contractor_payable' AND obligation_id=o.id) AS payable,
			 (SELECT count(*)::text FROM ledger_journals WHERE source_type='payout_returned' AND source_id=pa.id::text) AS returns
			 FROM payout_attempts pa JOIN obligations o ON o.id=pa.obligation_id WHERE pa.id=$1`,
				[attemptId],
			);
			expect(row.rows[0]).toEqual({
				status: "returned",
				return_code: "R06",
				obligation_status: "due",
				cash: "1000000",
				payable: "9000",
				returns: "1",
			});
		} finally {
			await app.close();
		}
	});

	it("holds a return delivered before settlement and applies it when earlier evidence arrives", async () => {
		const app = buildApp(pool, config);
		const send = (payload: object) => {
			const raw = JSON.stringify(payload);
			return app.inject({
				method: "POST",
				url: "/api/column/webhook",
				headers: headers(raw),
				payload: raw,
			});
		};
		try {
			const returned = {
				...event("evt_return_first", "returned", {
					return_details: [{ return_code: "R02" }],
				}),
				created_at: "2026-12-21T12:00:00Z",
			};
			expect((await send(returned)).json().disposition).toBe("review");
			await importSettlementReport(pool, "report_waiting", [
				{
					effective_at: "2026-12-20T12:00:00Z",
					bank_account_id: "bacc_test",
					transaction_id: "acht_webhook",
					transaction_type: "ach.outgoing_transfer.settled",
					currency: "USD",
					available_amount: "-9000",
				},
			]);
			await expect(
				repairSettledPayoutLedger(
					pool,
					"report_waiting",
					1,
					"bacc_test",
					"column",
				),
			).rejects.toThrow("requires manual review");
			const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
				Response.json({
					id: "acht_webhook",
					bank_account_id: "bacc_test",
					amount: 9000,
					type: "CREDIT",
					currency_code: "USD",
					status: "settled",
				}),
			);
			await expect(
				syncPayoutBatch(pool, batchId, {
					apiKey: "test_key",
					bankAccountId: "bacc_test",
					fetcher,
				}),
			).rejects.toThrow("requires manual review");
			expect(
				(
					await pool.query<{ status: string }>(
						"SELECT status FROM payout_attempts WHERE id=$1",
						[attemptId],
					)
				).rows[0]?.status,
			).toBe("submitted");
			expect(
				(await send(event("evt_settlement_later_delivery", "settled"))).json()
					.disposition,
			).toBe("applied");
			const state = await pool.query<{
				status: string;
				disposition: string;
				returns: string;
			}>(
				`SELECT pa.status, ce.disposition,
			 (SELECT count(*)::text FROM ledger_journals WHERE source_type='payout_returned' AND source_id=pa.id::text) AS returns
			 FROM payout_attempts pa CROSS JOIN column_event_inbox ce WHERE pa.id=$1 AND ce.event_id='evt_return_first'`,
				[attemptId],
			);
			expect(state.rows[0]).toEqual({
				status: "returned",
				disposition: "applied",
				returns: "1",
			});
		} finally {
			await app.close();
		}
	});

	it("blocks another payout when a conflicting copy arrives after a return", async () => {
		const app = buildApp(pool, config);
		const send = (payload: object) => {
			const raw = JSON.stringify(payload);
			return app.inject({
				method: "POST",
				url: "/api/column/webhook",
				headers: headers(raw),
				payload: raw,
			});
		};
		try {
			await send(event("evt_settled", "settled"));
			await send(
				event("evt_returned", "returned", {
					return_details: [{ return_code: "R02" }],
				}),
			);
			expect(
				(
					await send(
						event("evt_returned", "returned", {
							return_details: [{ return_code: "R06" }],
						}),
					)
				).statusCode,
			).toBe(409);
			await expect(createPayoutBatch(pool, [obligationId])).rejects.toThrow(
				"Event evidence requires review",
			);
			expect(
				(
					await pool.query(
						"SELECT id FROM payout_attempts WHERE obligation_id=$1",
						[obligationId],
					)
				).rowCount,
			).toBe(1);
		} finally {
			await app.close();
		}
	});

	it("blocks a new payout after return dispute evidence", async () => {
		const app = buildApp(pool, config);
		const send = (payload: object) => {
			const raw = JSON.stringify(payload);
			return app.inject({
				method: "POST",
				url: "/api/column/webhook",
				headers: headers(raw),
				payload: raw,
			});
		};
		try {
			await send(event("evt_settled", "settled"));
			await send(
				event("evt_returned", "returned", {
					return_details: [{ return_code: "R02" }],
				}),
			);
			expect(
				(await send(event("evt_dispute", "return_contested"))).json()
					.disposition,
			).toBe("review");
			await expect(createPayoutBatch(pool, [obligationId])).rejects.toThrow(
				"Event evidence requires review",
			);
		} finally {
			await app.close();
		}
	});

	it("does not submit a queued replacement after conflicting return evidence", async () => {
		const app = buildApp(pool, config);
		const send = (payload: object) => {
			const raw = JSON.stringify(payload);
			return app.inject({
				method: "POST",
				url: "/api/column/webhook",
				headers: headers(raw),
				payload: raw,
			});
		};
		try {
			await send(event("evt_original_settled", "settled"));
			await send(
				event("evt_original_returned", "returned", {
					return_details: [{ return_code: "R02" }],
				}),
			);
			const replacement = await createPayoutBatch(pool, [obligationId]);
			await send(
				event("evt_original_returned", "returned", {
					return_details: [{ return_code: "R06" }],
				}),
			);
			const fetcher = vi.fn<typeof fetch>();
			await submitPayoutBatch(pool, replacement.id, {
				mode: "column",
				columnApiKey: "test_key",
				columnBankAccountId: "bacc_test",
				fetcher,
			});
			expect(fetcher).not.toHaveBeenCalled();
			const attempt = await pool.query(
				"SELECT status, error_message FROM payout_attempts WHERE id=$1",
				[replacement.attempts[0]?.id],
			);
			expect(attempt.rows[0]).toEqual({
				status: "queued",
				error_message: "Event evidence requires review before submission.",
			});
			const obligation = await pool.query(
				"SELECT status FROM obligations WHERE id=$1",
				[obligationId],
			);
			expect(obligation.rows[0]?.status).toBe("in_progress");
		} finally {
			await app.close();
		}
	});

	it("serializes submission against concurrent review evidence", async () => {
		const app = buildApp(pool, config);
		const send = (payload: object) => {
			const raw = JSON.stringify(payload);
			return app.inject({
				method: "POST",
				url: "/api/column/webhook",
				headers: headers(raw),
				payload: raw,
			});
		};
		const client = await pool.connect();
		try {
			await send(event("evt_first_settlement", "settled"));
			await send(
				event("evt_first_return", "returned", {
					return_details: [{ return_code: "R02" }],
				}),
			);
			await send(event("evt_pending_review", "initiated"));
			const replacement = await createPayoutBatch(pool, [obligationId]);
			await client.query("BEGIN");
			await client.query("SELECT id FROM obligations WHERE id=$1 FOR UPDATE", [
				obligationId,
			]);
			await client.query(
				"UPDATE column_event_inbox SET disposition='review' WHERE event_id='evt_pending_review'",
			);
			const fetcher = vi.fn<typeof fetch>();
			const submit = submitPayoutBatch(pool, replacement.id, {
				mode: "column",
				columnApiKey: "test_key",
				columnBankAccountId: "bacc_test",
				fetcher,
			});
			await client.query("COMMIT");
			await submit;
			expect(fetcher).not.toHaveBeenCalled();
			expect(
				(
					await pool.query("SELECT status FROM payout_attempts WHERE id=$1", [
						replacement.attempts[0]?.id,
					])
				).rows[0]?.status,
			).toBe("queued");
		} finally {
			client.release();
			await app.close();
		}
	});

	it("records an already-started payout and preserves later dispute evidence", async () => {
		const app = buildApp(pool, config);
		const send = (payload: object) => {
			const raw = JSON.stringify(payload);
			return app.inject({
				method: "POST",
				url: "/api/column/webhook",
				headers: headers(raw),
				payload: raw,
			});
		};
		try {
			await send(event("evt_old_settled", "settled"));
			await send(
				event("evt_old_return", "returned", {
					return_details: [{ return_code: "R02" }],
				}),
			);
			const replacement = await createPayoutBatch(pool, [obligationId]);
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
			const submit = submitPayoutBatch(pool, replacement.id, {
				mode: "column",
				columnApiKey: "test_key",
				columnBankAccountId: "bacc_test",
				fetcher,
			});
			await called;
			expect(
				(await send(event("evt_old_dispute", "return_contested"))).json()
					.disposition,
			).toBe("review");
			release(Response.json({ id: "acht_replacement", status: "initiated" }));
			await submit;
			expect(fetcher).toHaveBeenCalledOnce();
			expect(
				(
					await pool.query(
						"SELECT status, provider_transfer_id FROM payout_attempts WHERE id=$1",
						[replacement.attempts[0]?.id],
					)
				).rows[0],
			).toEqual({
				status: "submitted",
				provider_transfer_id: "acht_replacement",
			});
		} finally {
			await app.close();
		}
	});

	it("quarantines mismatched evidence and conflicting copies", async () => {
		const app = buildApp(pool, config);
		const send = (payload: object) => {
			const raw = JSON.stringify(payload);
			return app.inject({
				method: "POST",
				url: "/api/column/webhook",
				headers: headers(raw),
				payload: raw,
			});
		};
		try {
			expect(
				(await send(event("evt_mismatch", "returned", { amount: 8999 }))).json()
					.disposition,
			).toBe("review");
			expect(
				(await send(event("evt_mismatch", "returned", { amount: 9000 })))
					.statusCode,
			).toBe(409);
			const inbox = await pool.query<{ disputed: boolean }>(
				"SELECT disputed FROM column_event_inbox WHERE event_id = 'evt_mismatch'",
			);
			expect(inbox.rows[0]?.disputed).toBe(true);
			expect(
				(await send(event("evt_after_conflict", "settled"))).json().disposition,
			).toBe("review");
			expect(
				(
					await pool.query(
						"SELECT id FROM ledger_journals WHERE source_type='payout_returned' AND source_id=$1",
						[attemptId],
					)
				).rowCount,
			).toBe(0);
		} finally {
			await app.close();
		}
	});

	it("rolls back event and journal together if processing fails and accepts retry", async () => {
		const app = buildApp(pool, config);
		const raw = JSON.stringify(event("evt_crash", "settled"));
		const send = () =>
			app.inject({
				method: "POST",
				url: "/api/column/webhook",
				headers: headers(raw),
				payload: raw,
			});
		try {
			await pool.query(
				`CREATE FUNCTION reject_event_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$`,
			);
			await pool.query(
				"CREATE TRIGGER reject_event BEFORE UPDATE ON column_event_inbox FOR EACH ROW EXECUTE FUNCTION reject_event_commit()",
			);
			expect((await send()).statusCode).toBe(500);
			expect(
				(
					await pool.query(
						"SELECT event_id FROM column_event_inbox WHERE event_id='evt_crash'",
					)
				).rowCount,
			).toBe(0);
			expect(
				(
					await pool.query(
						"SELECT id FROM ledger_journals WHERE source_type='payout_settled' AND source_id=$1",
						[attemptId],
					)
				).rowCount,
			).toBe(0);
			await pool.query("DROP TRIGGER reject_event ON column_event_inbox");
			expect((await send()).statusCode).toBe(202);
			expect((await send()).json().duplicate).toBe(true);
			expect(
				(
					await pool.query(
						"SELECT id FROM ledger_journals WHERE source_type='payout_settled' AND source_id=$1",
						[attemptId],
					)
				).rowCount,
			).toBe(1);
		} finally {
			await app.close();
		}
	});
});
