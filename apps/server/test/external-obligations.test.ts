import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { reviewActivity } from "../src/cases/account-activity";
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
	it("keeps the wrong-account return separate from a corrected review", async () => {
		const key = { source: "synthetic", externalId: "return-correction" };
		const post = (url: string, data: object) =>
			app.inject({ method: "POST", url, payload: { ...key, ...data } });
		const review = (fixture: string) =>
			post("/api/exception-cases/activity", { fixture });
		const readCase = async () =>
			(
				await app.inject(
					`/api/exception-cases/export?${new URLSearchParams(key)}`,
				)
			).json();
		const imported = await post("/api/external-obligations", {
			bankAccountId: "bacc-original",
			beneficiaryReference: "recipient",
			amountMinor: "9000",
			currency: "USD",
		});
		expect(imported.statusCode).toBe(201);
		const wrong = await review("wrong-account-return");
		expect(wrong.statusCode).toBe(201);
		const revision = wrong.json().revisionId;
		const decision = await post("/api/exception-cases/dispositions", {
			activityRevisionId: revision,
			decision: "escalate",
			note: "Return belongs to another account",
		});
		expect(decision.statusCode).toBe(201);
		const original = await readCase();
		expect(original.activity[0].snapshot.result).toMatchObject({
			reason: "awaiting-return",
			duplicateCount: 1,
			postings: [
				{
					finding: "different-account",
					posting: {
						kind: "return",
						amountMinor: "9000",
						bankAccountId: "bacc-original-other",
					},
				},
				{
					finding: "consistent",
					posting: { kind: "debit", amountMinor: "-9000" },
				},
			],
		});
		const corrections = await Promise.all([
			review("late-return"),
			review("late-return"),
		]);
		expect(corrections.map((r) => r.statusCode).sort()).toEqual([200, 201]);
		expect((await review("wrong-account-return")).json().revisionId).toBe(
			revision,
		);
		const updated = await readCase();
		expect(updated.activity).toHaveLength(2);
		const correctedRevision = updated.activity[1].revisionId;
		expect(correctedRevision).not.toBe(revision);
		for (const response of corrections)
			expect(response.json().revisionId).toBe(correctedRevision);
		expect(updated.activity[0]).toEqual(original.activity[0]);
		expect(updated.activity[1].snapshot.result.reason).toBe(
			"debit-and-return-observed",
		);
		expect(updated.dispositions).toEqual(original.dispositions);
		expect(updated.dispositions[0].activityRevisionId).toBe(revision);
		expect(updated).toMatchObject({
			status: "unresolved",
			payoutAuthorized: false,
		});
	});
	it("exports replayable activity revisions and deduplicates disposition retries", async () => {
		const key = { source: "synthetic", externalId: "activity-case" };
		const post = (url: string, payload: object) =>
			app.inject({ method: "POST", url, payload });
		const ledger = () =>
			pool.query(`SELECT (SELECT count(*) FROM ledger_journals) AS journals,
			(SELECT count(*) FROM ledger_entries) AS entries,
			(SELECT count(*) FROM payout_attempts) AS attempts`);
		const before = (await ledger()).rows;
		expect(
			(
				await post("/api/external-obligations", {
					...key,
					bankAccountId: "bacc-case",
					currency: "USD",
					beneficiaryReference: "synthetic-beneficiary",
					amountMinor: "9000",
				})
			).statusCode,
		).toBe(201);
		const fixture = (name: string) =>
			post("/api/exception-cases/activity", { ...key, fixture: name });
		const responses = await Promise.all([
			fixture("debit-only"),
			fixture("debit-only"),
		]);
		expect(responses.map((result) => result.statusCode).sort()).toEqual([
			200, 201,
		]);
		const firstRevision = responses[0].json().revisionId;
		expect(responses[1].json().revisionId).toBe(firstRevision);
		const disposition = (revision: string) =>
			post("/api/exception-cases/dispositions", {
				...key,
				decision: "wait",
				note: "Keep for review",
				activityRevisionId: revision,
			});
		const attempts = await Promise.all([
			disposition(firstRevision),
			disposition(firstRevision),
		]);
		expect(attempts.map((result) => result.statusCode).sort()).toEqual([
			200, 201,
		]);
		expect((await disposition("1invalid")).statusCode).toBe(400);
		const late = await fixture("late-return");
		expect(late.statusCode).toBe(201);
		expect((await disposition(late.json().revisionId)).statusCode).toBe(201);
		for (const name of ["partial-pages", "rolled-up", "amount-conflict"])
			expect((await fixture(name)).statusCode).toBe(201);
		const otherKey = { ...key, externalId: "other-activity-case" };
		expect(
			(
				await post("/api/external-obligations", {
					...otherKey,
					bankAccountId: "bacc-other",
					currency: "USD",
					beneficiaryReference: "synthetic-beneficiary",
					amountMinor: "9000",
				})
			).statusCode,
		).toBe(201);
		expect(
			(
				await post("/api/exception-cases/dispositions", {
					...otherKey,
					decision: "wait",
					note: "Other case",
					activityRevisionId: firstRevision,
				})
			).statusCode,
		).toBe(404);
		const result = (
			await app.inject(
				"/api/exception-cases/export?source=synthetic&externalId=activity-case",
			)
		).json();
		expect(result).toMatchObject({
			version: 2,
			status: "unresolved",
			payoutAuthorized: false,
		});
		expect(
			result.dispositions.map(
				(entry: { activityRevisionId: string }) => entry.activityRevisionId,
			),
		).toEqual([firstRevision, late.json().revisionId]);
		expect(
			result.activity.map(
				(entry: { snapshot: { result: { reason: string } } }) =>
					entry.snapshot.result.reason,
			),
		).toEqual([
			"awaiting-return",
			"debit-and-return-observed",
			"partial-pages",
			"ambiguous-postings",
			"ambiguous-postings",
		]);
		for (const { snapshot } of result.activity)
			expect(reviewActivity(snapshot.input)).toEqual(snapshot.result);
		expect(result.activity[1].snapshot.result).toMatchObject({
			duplicateCount: 1,
			postings: [
				{ posting: { amountMinor: "9000" }, finding: "consistent" },
				{ posting: { amountMinor: "-9000" }, finding: "consistent" },
				{ posting: { amountMinor: "-9000" }, finding: "different-account" },
			],
		});
		await expect(
			pool.query("DELETE FROM case_activity_reviews"),
		).rejects.toThrow("append-only");
		expect((await ledger()).rows).toEqual(before);
	});
});
