import { expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createIsolatedTestPool } from "./test-pool";

it("exports all other cases citing the exact same report row", async () => {
	const { pool, cleanup } = await createIsolatedTestPool();
	const app = buildApp(pool, { bankMode: "replay" });
	try {
		await app.ready();
		await pool.query(`INSERT INTO external_obligations
			 (source, external_id, bank_account_id, beneficiary_reference, amount_minor, currency)
			 VALUES
			 ('synthetic', 'original', 'bacc-expected', 'recipient', 3000, 'USD'),
			 ('another-source', 'original', 'bacc-other', 'recipient', 3000, 'USD'),
			 ('another-source', 'different-row', 'bacc-other', 'recipient', 3000, 'USD'),
			 ('another-source', 'different-report', 'bacc-other', 'recipient', 3000, 'USD')`);
		const original = { source: "synthetic", externalId: "original" };
		const reportRow = {
			effective_at: "2026-01-01T00:00:00Z",
			bank_account_id: "bacc-expected",
			transaction_id: "acht-synthetic",
			transaction_type: "ach.outgoing_transfer.settled",
			currency: "USD",
			available_amount: "-3000",
		};
		for (const [reportId, rows] of [
			["report", [reportRow, reportRow]],
			["another-report", [reportRow]],
		] as const) {
			const result = await app.inject({
				method: "POST",
				url: "/api/reconciliation/reports",
				payload: { reportId, rows },
			});
			expect(result.statusCode).toBe(201);
		}
		async function cite(
			source: string,
			externalId: string,
			reportId: string,
			rowNumber: number,
		) {
			const result = await app.inject({
				method: "POST",
				url: "/api/exception-cases/evidence",
				payload: { source, externalId, reportId, rowNumber },
			});
			expect(result.statusCode).toBe(201);
		}
		await cite(original.source, original.externalId, "report", 1);
		await cite("another-source", "original", "report", 1);
		await cite("another-source", "different-row", "report", 2);
		await cite("another-source", "different-report", "another-report", 1);

		await pool.query(`INSERT INTO external_obligations
			 (source, external_id, bank_account_id, beneficiary_reference, amount_minor, currency)
			 SELECT 'bulk', 'split-' || lpad(i::text, 3, '0'), 'bacc-expected', 'recipient', 3000, 'USD'
			 FROM generate_series(1, 101) AS series(i)`);
		await pool.query(`INSERT INTO case_evidence_links
			 (source, external_id, report_id, row_number, snapshot)
			 SELECT o.source, o.external_id, r.report_id, r.row_number, to_jsonb(r)
			 FROM external_obligations o CROSS JOIN settlement_reports r
			 WHERE o.source='bulk' AND r.report_id='report' AND r.row_number=1`);

		const listed = await app.inject("/api/external-obligations");
		expect(listed.json().obligations).toHaveLength(100);
		const exported = await app.inject(
			`/api/exception-cases/export?${new URLSearchParams(original)}`,
		);
		expect(exported.statusCode).toBe(200);
		expect(exported.json()).toMatchObject({
			status: "unresolved",
			payoutAuthorized: false,
			evidence: [
				{
					reportId: "report",
					rowNumber: 1,
					accountMatches: true,
					otherCaseCount: 102,
					otherCases: [
						{ source: "another-source", externalId: "original" },
						...Array.from({ length: 101 }, (_, i) => ({
							source: "bulk",
							externalId: `split-${String(i + 1).padStart(3, "0")}`,
						})),
					],
				},
			],
		});
		const differentRow = await app.inject(
			"/api/exception-cases/export?source=another-source&externalId=different-row",
		);
		expect(differentRow.statusCode).toBe(200);
		expect(differentRow.json().evidence).toMatchObject([
			{
				rowNumber: 2,
				accountMatches: false,
				otherCaseCount: 0,
				otherCases: [],
			},
		]);
		expect(
			(await pool.query("SELECT count(*) FROM payout_attempts")).rows,
		).toEqual([{ count: "0" }]);
	} finally {
		await app.close();
		await cleanup();
	}
});
