import { expect, it } from "vitest";
import { buckets, closeFixture } from "./close-fixture";
import { closeText, reviewClose } from "./close-review";

const review = (data = closeFixture()) => reviewClose(closeText(data));

it("isolates a one-cent discontinuity even with all daily checks agreeing", () => {
	const result = review();
	expect(result.accounts.map((a) => a.status)).toEqual([
		"mismatch",
		"consistent",
	]);
	const market = result.accounts[0];
	expect(market?.checks).toHaveLength(21);
	expect(market?.checks.filter((c) => c.observed !== c.expected)).toEqual([
		{ label: "available carry", expected: "100001", observed: "100000" },
	]);
	expect(market?.previousRows).toEqual(["1"]);
	expect(market?.transactionRows).toEqual(["1", "2"]);
	expect(result.payoutAuthorized).toBe(false);
	expect(reviewClose(JSON.stringify(result))).toEqual(result);
	expect(() =>
		reviewClose(JSON.stringify({ ...result, accounts: [] })),
	).toThrow(/differs/);
});

it("distinguishes missing evidence from inactivity and from zero-net omissions", () => {
	expect(() => review(closeFixture("partial"))).toThrow(/row count/);
	const omitted = review(closeFixture("omitted"));
	expect(omitted.accounts[0]?.issues).toHaveLength(3);
	expect(omitted.accounts[1]?.status).toBe("consistent");
	const data = closeFixture("clean");
	data.previous.rows.shift();
	data.previous.row_count = "1";
	expect(review(data).accounts[0]?.status).toBe("unverified");
});

it("rejects inconsistent scope and unsafe numeric input", () => {
	const data = closeFixture();
	for (const change of [
		{ status: "scheduled" },
		{ time_zone: "UTC" },
		{ from_date: "2026-03-06" },
		{ id: data.today.id },
		{ type: "other" },
	]) {
		expect(() =>
			review({ ...data, previous: { ...data.previous, ...change } }),
		).toThrow();
	}
	expect(() =>
		reviewClose(closeText(data).replace('"9000"', "9000.0000000000001")),
	).toThrow(/Quote/);
});

it("checks all four prior balances without floating-point rounding", () => {
	for (const bucket of buckets) {
		const data = closeFixture("clean");
		const first = data.previous.rows[0];
		if (!first) throw Error("missing previous day");
		first[`${bucket}_balance_close`] = "9007199254740993";
		expect(
			review(data).accounts[0]?.checks.find(
				(c) => c.label === `${bucket} carry`,
			)?.expected,
		).toBe("9007199254740993");
	}
});

it("quarantines duplicate stages, inaccurate running balances and the next local midnight", () => {
	for (const change of [
		{ transaction_type: "ach.outgoing_transfer.settled" },
		{ available_balance: "99999" },
		{ effective_at_utc: "2026-03-09T04:00:00Z" },
		{ transaction_id: " " },
	]) {
		const data = closeFixture("clean");
		data.movements.rows[1] = { ...data.movements.rows[1], ...change };
		expect(review(data).accounts.map((x) => x.status)).toEqual([
			"unverified",
			"consistent",
		]);
	}
});
