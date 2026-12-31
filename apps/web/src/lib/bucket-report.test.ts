import { describe, expect, it } from "vitest";
import { auditBucketReport } from "./bucket-report";
const opening = { available: "10000", pending: "0", locked: "0", holding: "0" };
const windowStart = "2026-12-20T00:00:00Z";
const windowEnd = "2026-12-21T00:00:00Z";
const row = {
	bank_account_id: "bacc_test",
	currency: "USD",
	transaction_id: "acht_1",
	transaction_type: "ach.outgoing_transfer.settled",
	effective_at_utc: "2026-12-20T12:00:00Z",
	available_amount: -100,
	available_balance: 9900,
	pending_amount: 0,
	pending_balance: 0,
	locked_amount: 0,
	locked_balance: 0,
	holding_amount: 0,
	holding_balance: 0,
};
describe("four-bucket report audit", () => {
	it("checks signed changes and running balances without rounding", () => {
		expect(
			auditBucketReport(
				JSON.stringify([row]),
				"bacc_test",
				windowStart,
				windowEnd,
				opening,
			),
		).toMatchObject({
			rows: 1,
			closing: { available: "9900", pending: "0", locked: "0", holding: "0" },
			issues: [],
		});
		const wrong = { ...row, holding_amount: "-5", holding_balance: "0" };
		expect(
			auditBucketReport(
				JSON.stringify([wrong]),
				"bacc_test",
				windowStart,
				windowEnd,
				opening,
			).issues[0],
		).toContain("holding balance expected -5");
	});
	it("rejects unsafe currency, account, timestamps and integer values", () => {
		for (const changed of [
			{ currency: "EUR" },
			{ bank_account_id: "other" },
			{ effective_at_utc: "2026-12-21T00:00:00Z" },
			{ pending_amount: 1.2 },
		])
			expect(() =>
				auditBucketReport(
					JSON.stringify([{ ...row, ...changed }]),
					"bacc_test",
					windowStart,
					windowEnd,
					opening,
				),
			).toThrow();
	});
	it("flags duplicate rows and ambiguous same-time ordering", () => {
		const result = auditBucketReport(
			JSON.stringify([row, row]),
			"bacc_test",
			windowStart,
			windowEnd,
			opening,
		);
		expect(result.issues.join(" ")).toContain("duplicate row");
		expect(result.issues.join(" ")).toContain("equal timestamps");
	});
});
