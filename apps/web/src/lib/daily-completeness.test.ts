import { describe, expect, it } from "vitest";
import { auditBucketReport } from "./bucket-report";
import { auditDailyCompleteness } from "./daily-completeness";

const opening = { available: "500", pending: "5", locked: "6", holding: "7" };
const summary = {
	bank_account_id: "bacc_fixture",
	currency: "USD",
	date: "2026-03-08",
	time_zone: "America/New_York",
	transaction_count: 3,
	available_balance_open: 500,
	available_balance_credit: 100,
	available_balance_debit: -125,
	available_balance_close: 475,
	pending_balance_open: 5,
	pending_balance_credit: 25,
	pending_balance_debit: 0,
	pending_balance_close: 30,
	locked_balance_open: 6,
	locked_balance_credit: 0,
	locked_balance_debit: -2,
	locked_balance_close: 4,
	holding_balance_open: 7,
	holding_balance_credit: 2,
	holding_balance_debit: 0,
	holding_balance_close: 9,
};
const first = {
	bank_account_id: "bacc_fixture",
	currency: "USD",
	transaction_id: "acht_one",
	transaction_type: "ach.outgoing_transfer.settled",
	effective_at_utc: "2026-03-08T05:00:00Z",
	available_amount: -100,
	available_balance: 400,
	pending_amount: 0,
	pending_balance: 5,
	locked_amount: 0,
	locked_balance: 6,
	holding_amount: 0,
	holding_balance: 7,
};
const second = {
	...first,
	transaction_type: "ach.outgoing_transfer.returned",
	effective_at_utc: "2026-03-08T07:00:00Z",
	available_amount: 100,
	available_balance: 500,
};
const last = {
	...first,
	transaction_id: "acht_two",
	effective_at_utc: "2026-03-09T03:59:59.999Z",
	available_amount: -25,
	available_balance: 475,
	pending_amount: 25,
	pending_balance: 30,
	locked_amount: -2,
	locked_balance: 4,
	holding_amount: 2,
	holding_balance: 9,
};
const input = {
	account: summary.bank_account_id,
	date: summary.date,
	timeZone: summary.time_zone,
	opening,
	summary: JSON.stringify(summary),
	report: JSON.stringify([first, second, last]),
};
function report(...rows: unknown[]) {
	return auditDailyCompleteness({ ...input, report: JSON.stringify(rows) });
}
describe("independent daily summary", () => {
	it("includes the full 23-hour day, excluding the adjacent midnights", () => {
		const result = auditDailyCompleteness(input);
		expect(result.status).toBe("consistent");
		expect(result.checks).toHaveLength(17);
		expect(
			report(
				{ ...first, effective_at_utc: "2026-03-08T04:59:59.999Z" },
				second,
				last,
			).status,
		).toBe("unverified");
		expect(
			report(first, second, {
				...last,
				effective_at_utc: "2026-03-09T04:00:00Z",
			}).status,
		).toBe("unverified");
	});
	it("includes both repeated local hours and the last minute of a 25-hour day", () => {
		const date = "2026-11-01";
		const rows = [
			{ ...first, effective_at_utc: "2026-11-01T05:30:00Z" },
			{ ...second, effective_at_utc: "2026-11-01T06:30:00Z" },
			{ ...last, effective_at_utc: "2026-11-02T04:59:59Z" },
		];
		expect(
			auditDailyCompleteness({
				...input,
				date,
				summary: JSON.stringify([{ ...summary, date }]),
				report: JSON.stringify(rows),
			}).status,
		).toBe("consistent");
	});
	it.each([
		{
			name: "omitted zero-net pair",
			rows: [last],
			diffs: ["Transaction count", "Available credit", "Available debit"],
		},
		{
			name: "altered pair",
			rows: [
				{ ...first, available_amount: -90, available_balance: 410 },
				{ ...second, available_amount: 90 },
				last,
			],
			diffs: ["Available credit", "Available debit"],
		},
	])(
		"detects $name even when all four closing balances agree",
		({ rows, diffs }) => {
			const baseline = auditBucketReport(
				JSON.stringify(rows),
				input.account,
				"2026-03-08T05:00:00Z",
				"2026-03-09T04:00:00Z",
				opening,
			);
			expect(baseline).toMatchObject({
				issues: [],
				closing: { available: "475", pending: "30", locked: "4", holding: "9" },
			});
			const result = report(...rows);
			expect(result.status).toBe("mismatch");
			expect(
				result.checks
					.filter((x) => x.expected !== x.observed)
					.map((x) => x.label),
			).toEqual(diffs);
		},
	);
	it("compares every field independently", () => {
		for (const [key, value] of Object.entries(summary)) {
			if (typeof value !== "number") continue;
			const result = auditDailyCompleteness({
				...input,
				summary: JSON.stringify({ ...summary, [key]: value + 1 }),
			});
			expect(result.status, key).toBe("mismatch");
			expect(result.issues).toHaveLength(1);
		}
	});
	it("preserves signed minor units above the safe numeric range", () => {
		const amount = "9007199254740993";
		const rows = [
			{
				...first,
				available_amount: `-${amount}`,
				available_balance: "-9007199254740493",
			},
			{ ...second, available_amount: amount },
			last,
		];
		const exact = {
			...summary,
			available_balance_credit: amount,
			available_balance_debit: "-9007199254741018",
		};
		expect(
			auditDailyCompleteness({
				...input,
				report: JSON.stringify(rows),
				summary: JSON.stringify(exact),
			}).status,
		).toBe("consistent");
	});
	it("leaves missing, malformed or differently scoped summaries unverified", () => {
		for (const patch of [
			{ bank_account_id: "another" },
			{ currency: "CAD" },
			{ date: "2026-03-09" },
			{ time_zone: "UTC" },
			{ available_balance_credit: undefined },
			{ holding_balance_close: 1.2 },
			{ transaction_count: 2 ** 53 },
		]) {
			expect(
				auditDailyCompleteness({
					...input,
					summary: JSON.stringify({ ...summary, ...patch }),
				}).status,
			).toBe("unverified");
		}
		for (const partial of [
			{ report: "" },
			{ report: "[]" },
			{ summary: "" },
			{ summary: "{" },
			{ summary: "[]" },
			{ opening: { ...opening, available: "" } },
		])
			expect(auditDailyCompleteness({ ...input, ...partial }).status).toBe(
				"unverified",
			);
	});
	it("declines rolled-up, ambiguous, inconsistent and cross-account evidence", () => {
		for (const patch of [
			{ transaction_id: "tbat_example" },
			{ transaction_type: "batch.settled" },
			{ bank_account_id: "another" },
			{ currency: "EUR" },
			{ effective_at_utc: second.effective_at_utc },
			{ pending_balance: 6 },
		]) {
			expect(report({ ...first, ...patch }, second, last).status).toBe(
				"unverified",
			);
		}
	});
	it("reports only aggregate agreement when transaction identities change", () => {
		const result = report(
			{ ...first, transaction_id: "unrelated" },
			second,
			last,
		);
		expect(Object.keys(result).sort()).toEqual(["checks", "issues", "status"]);
		expect(result.status).toBe("consistent");
		expect(JSON.stringify(result)).not.toContain("unrelated");
	});
});
