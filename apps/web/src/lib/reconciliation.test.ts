import { describe, expect, it } from "vitest";

import {
	isRepairableSettlementFinding,
	parseColumnReportJson,
} from "./reconciliation";

describe("Column transaction report parser", () => {
	const sample = {
		effective_at: "2026-10-27T16:10:00-05:00",
		bank_account_id: "bacc_demo",
		transaction_id: "acht_synthetic",
		transaction_type: "ach.outgoing_transfer.settled",
		currency: "USD",
		available_amount: "-9000",
	};
	it.each(["-9000.0000000000001", "1e-999"])(
		"rejects rounded raw cents %s",
		(amount) => {
			const json = JSON.stringify([sample]).replace('"-9000"', amount);
			expect(() => parseColumnReportJson(json)).toThrow(/exact integer/i);
		},
	);
	it("preserves quoted large cents and exact numeric integer forms", () => {
		const json = JSON.stringify([sample]);
		expect(
			parseColumnReportJson(json.replace('"-9000"', '"-9007199254740993"'))
				.rows[0]?.available_amount,
		).toBe("-9007199254740993");
		expect(
			parseColumnReportJson(json.replace('"-9000"', "-9.000e3")).rows[0]
				?.available_amount,
		).toBe("-9000");
	});
	it.each([
		{ effective_at: "2026-02-29T00:00:00Z" },
		{ transaction_id: " \t" },
		{ bank_account_id: " " },
		{ transaction_type: " " },
	])("rejects invalid dates and blank identifiers (%j)", (patch) => {
		expect(() =>
			parseColumnReportJson(JSON.stringify([{ ...sample, ...patch }])),
		).toThrow();
	});

	it("normalizes a Column JSON report into exact minor-unit strings", () => {
		expect(
			parseColumnReportJson(
				JSON.stringify([
					{
						effective_at: "2026-10-27T16:10:00Z",
						bank_account_id: "bacc_demo",
						transaction_id: "acht_demo",
						transaction_type: "ach.outgoing_transfer.settled",
						currency: "USD",
						available_amount: -9007199254740991,
					},
				]),
			),
		).toEqual({
			rows: [
				{
					effective_at: "2026-10-27T16:10:00Z",
					bank_account_id: "bacc_demo",
					transaction_id: "acht_demo",
					transaction_type: "ach.outgoing_transfer.settled",
					currency: "USD",
					available_amount: "-9007199254740991",
				},
			],
		});
	});

	it("rejects malformed JSON instead of silently importing partial evidence", () => {
		expect(() => parseColumnReportJson("{not-json")).toThrow(
			"Column report is not valid JSON.",
		);
	});

	it("allows repair only for one settled report row on a missing-ledger finding", () => {
		const finding = { classification: "missing_ledger_entry" };
		const row = {
			reportId: "report_1",
			rowNumber: 1,
			transactionType: "ach.outgoing_transfer.settled",
		};

		expect(isRepairableSettlementFinding(finding, [row])).toBe(true);
		expect(isRepairableSettlementFinding(finding, [row, row])).toBe(false);
		expect(
			isRepairableSettlementFinding(finding, [
				{ ...row, transactionType: "ach.outgoing_transfer.returned" },
			]),
		).toBe(false);
		expect(
			isRepairableSettlementFinding({ classification: "matched" }, [row]),
		).toBe(false);
	});
});
