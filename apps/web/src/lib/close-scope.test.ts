import { expect, it } from "vitest";
import { closeFixture } from "./close-fixture";
import { closeText, reviewClose } from "./close-review";

const run = (input: ReturnType<typeof closeFixture>) =>
	reviewClose(closeText(input));

it.each([
	{ bank_account_id: "other" },
	{ platform_id: "different" },
	{ coverage: "partial" },
])("blocks unrelated empty evidence %o", (change) => {
	const data = closeFixture("omitted");
	Object.assign(data.movements, change);
	expect(() => run(data)).toThrow(/scope/);
});

it("keeps omitted accounts in the independent roster", () => {
	const data = closeFixture("clean");
	for (const report of [data.previous, data.today]) {
		report.rows.pop();
		report.row_count = "1";
	}
	expect(run(data).accounts[1]?.status).toBe("unverified");
});

it("cites original row numbers for interleaved account evidence", () => {
	const data = closeFixture("clean");
	const rows = data.movements.rows;
	rows.splice(1, 0, {
		...rows[0],
		bank_account_id: "bacc_reserve",
		transaction_id: "other",
		available_amount: "0",
		available_balance: "25000",
	});
	data.movements.row_count = "3";
	rows[2] = { ...rows[2], available_balance: "99000" };
	const market = run(data).accounts[0];
	expect(market?.issues[0]).toContain("rpt_tx row 3:");
	expect(market?.transactionRows).toEqual(["1", "3"]);
});

it.each(["9999999999999999999", "9223372036854775808", "-9223372036854775809"])(
	"rejects out of range %s",
	(value) => {
		const data = closeFixture("clean");
		const first = data.previous.rows[0];
		if (!first) throw Error("Missing prior input");
		first.available_balance_close = value;
		expect(run(data).accounts[0]?.status).toBe("unverified");
	},
);

it.each(["9223372036854775807", "-9223372036854775808"])(
	"preserves signed int64 endpoint %s",
	(value) => {
		const data = closeFixture("clean");
		const first = data.previous.rows[0];
		if (!first) throw Error("Missing prior input");
		first.available_balance_close = value;
		expect(run(data).accounts[0]?.checks[0]?.expected).toBe(value);
	},
);
