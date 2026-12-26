import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createIsolatedTestPool } from "./test-pool";

let app: FastifyInstance;
let pool: Pool;
let cleanup: () => Promise<void>;

describe("external obligation import", () => {
	beforeAll(async () => {
		const isolated = await createIsolatedTestPool();
		pool = isolated.pool;
		cleanup = isolated.cleanup;
		app = buildApp(pool, { bankMode: "replay" });
		await app.ready();
	});
	afterAll(async () => {
		await app.close();
		await cleanup();
	});
	it("deduplicates concurrent imports and rejects a changed mapping", async () => {
		const payload = {
			source: "synthetic",
			externalId: "order-1",
			bankAccountId: "bacc-demo",
			beneficiaryReference: "beneficiary-a",
			amountMinor: "60000",
			currency: "USD",
		};
		const responses = await Promise.all(
			Array.from({ length: 2 }, () =>
				app.inject({
					method: "POST",
					url: "/api/external-obligations",
					payload,
				}),
			),
		);
		expect(responses.map((response) => response.statusCode).sort()).toEqual([
			200, 201,
		]);
		const conflict = await app.inject({
			method: "POST",
			url: "/api/external-obligations",
			payload: { ...payload, bankAccountId: "wrong" },
		});
		expect(conflict.statusCode).toBe(409);
		const result = await app.inject({
			method: "GET",
			url: "/api/external-obligations",
		});
		expect(result.json().obligations).toHaveLength(1);
		await expect(
			pool.query("UPDATE external_obligations SET amount_minor = 1"),
		).rejects.toThrow("append-only");
	});
	it("retains cross-account evidence without resolving or authorizing the case", async () => {
		const payload = {
			source: "synthetic",
			externalId: "case-2",
			bankAccountId: "bacc-expected",
			beneficiaryReference: "synthetic-beneficiary",
			amountMinor: "30000",
			currency: "USD",
		};
		await app.inject({
			method: "POST",
			url: "/api/external-obligations",
			payload,
		});
		const report = await app.inject({
			method: "POST",
			url: "/api/reconciliation/reports",
			payload: {
				reportId: "other-account",
				rows: [
					{
						effective_at: "2026-01-01T00:00:00Z",
						bank_account_id: "bacc-other",
						transaction_id: "acht-synthetic",
						transaction_type: "ach.outgoing_transfer.settled",
						currency: "USD",
						available_amount: "-30000",
					},
				],
			},
		});
		expect(report.statusCode).toBe(201);
		const link = {
			source: payload.source,
			externalId: payload.externalId,
			reportId: "other-account",
			rowNumber: 1,
		};
		expect(
			(
				await app.inject({
					method: "POST",
					url: "/api/exception-cases/evidence",
					payload: link,
				})
			).statusCode,
		).toBe(201);
		expect(
			(
				await app.inject({
					method: "POST",
					url: "/api/exception-cases/evidence",
					payload: link,
				})
			).json(),
		).toEqual({ linked: false });
		expect(
			(
				await app.inject({
					method: "POST",
					url: "/api/exception-cases/dispositions",
					payload: {
						source: payload.source,
						externalId: payload.externalId,
						decision: "escalate",
						note: "Wrong account",
					},
				})
			).statusCode,
		).toBe(201);
		expect(
			(
				await app.inject({
					method: "POST",
					url: "/api/exception-cases/dispositions",
					payload: {
						source: payload.source,
						externalId: payload.externalId,
						decision: "approve",
						note: "unsafe",
					},
				})
			).statusCode,
		).toBe(400);
		const response = await app.inject({
			method: "GET",
			url: "/api/exception-cases/export?source=synthetic&externalId=case-2",
		});
		expect(response.statusCode).toBe(200);
		const result = response.json();
		expect(result.status).toBe("unresolved");
		expect(result.payoutAuthorized).toBe(false);
		expect(result.evidence[0]).toMatchObject({
			accountMatches: false,
			amountMinor: "-30000",
			transferId: "acht-synthetic",
		});
		expect(result.dispositions[0].decision).toBe("escalate");
		await app.inject({
			method: "POST",
			url: "/api/reconciliation/reports",
			payload: {
				reportId: "matching-account",
				rows: [
					{
						effective_at: "2026-01-02T00:00:00Z",
						bank_account_id: "bacc-expected",
						transaction_id: "acht-matching",
						transaction_type: "ach.outgoing_transfer.settled",
						currency: "USD",
						available_amount: "-30000",
					},
				],
			},
		});
		await app.inject({
			method: "POST",
			url: "/api/exception-cases/evidence",
			payload: {
				...link,
				reportId: "matching-account",
			},
		});
		const matched = (
			await app.inject({
				method: "GET",
				url: "/api/exception-cases/export?source=synthetic&externalId=case-2",
			})
		).json();
		expect(
			matched.evidence.some(
				(row: { accountMatches: boolean }) => row.accountMatches,
			),
		).toBe(true);
		expect(matched.status).toBe("unresolved");
		expect(matched.payoutAuthorized).toBe(false);

		expect(
			Number(
				(await pool.query("SELECT count(*) AS count FROM payout_attempts"))
					.rows[0].count,
			),
		).toBe(0);
		await expect(pool.query("DELETE FROM case_evidence_links")).rejects.toThrow(
			"append-only",
		);
	});
});
