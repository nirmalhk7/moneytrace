import { expect, it } from "vitest";
import { closeFixture, returnDay } from "./close-fixture";
import {
	closeText,
	correctReview,
	followClose,
	recordDecision,
	reviewClose,
} from "./close-review";
import { sampleCorrection } from "./receipt-fixture";

function original() {
	const day = recordDecision(reviewClose(closeText(closeFixture("receipts"))), {
		transfer: "acht_5",
		decision: "wait",
		note: "Verify assignment",
	});
	return recordDecision(followClose(day, closeText(returnDay())), {
		transfer: "acht_1",
		decision: "escalate",
		note: "Trace return",
	});
}
const change = (data: object = {}) =>
	correctReview(original(), JSON.stringify({ ...sampleCorrection, ...data }));

it("retains original notes, bank evidence and return while recomputing both closes", () => {
	const initial = original();
	const fixed = change();
	expect(fixed.revision?.original).toEqual(initial);
	expect(initial.prior?.queue?.totals[0]?.cents).toBe("11500");
	expect(initial.queue?.totals[0]?.cents).toBe("5500");
	expect(fixed.prior?.queue?.totals[0]?.cents).toBe("14500");
	expect(fixed.queue?.totals[0]?.cents).toBe("8500");
	expect(fixed.prior?.inputs.registry?.references).toEqual(
		initial.prior?.inputs.registry?.references,
	);
	expect(fixed.inputs).toEqual(initial.inputs);
	expect(fixed.prior?.accounts).toEqual(initial.prior?.accounts);
	expect(fixed.accounts).toEqual(initial.accounts);
	expect(fixed.prior?.inputs.today.rows[0]?.available_balance_close).toBe(
		"119000",
	);
	expect(fixed.inputs.today.rows[0]?.available_balance_close).toBe("113000");
	expect(fixed.queue?.items[0]?.status).toBe("Returned");
	expect(fixed.queue?.items[4]?.status).toBe("Attributed");
	expect(fixed.payoutAuthorized).toBe(false);
	expect(reviewClose(JSON.stringify(fixed))).toEqual(fixed);
	expect(() =>
		correctReview(fixed, JSON.stringify(sampleCorrection)),
	).toThrow();
});

it("still holds a corrected unknown number when the receipt expects num_b", () => {
	const fixed = change({
		numbers: [
			...sampleCorrection.numbers,
			{ id: "num_unknown", bank: "bacc_market", customer: "Clover" },
		],
	});
	expect(fixed.queue?.items[2]).toMatchObject({
		status: "Suspense",
		reason: expect.stringContaining("conflict"),
	});
	expect(fixed.queue?.totals).toEqual([{ customer: "Alder", cents: "8500" }]);
});

it.each([
	{ day: "2026-03-09" },
	{ zone: "UTC" },
	{ coverage: "partial" },
	{ platform_id: "other" },
	{ reason: " " },
	{ source: "" },
	{ references: [] },
	{ numbers: [] },
	{ numbers: [...sampleCorrection.numbers, ...sampleCorrection.numbers] },
	{ numbers: [{ ...sampleCorrection.numbers[0], bank: "bacc_reserve" }] },
	{ numbers: [{ ...sampleCorrection.numbers[0], customer: "Clover" }] },
])("rejects invalid correction %o", (data) =>
	expect(() => change(data)).toThrow(),
);

it("rejects later mappings with a different parent even when the next close is quiet for that number", () => {
	const first = closeFixture("receipts");
	if (!first.registry) throw Error("missing sample");
	const registry = {
		...first.registry,
		day: "2026-03-09",
		numbers: [{ id: "num_shared", bank: "bacc_reserve", customer: "Alder" }],
		references: [],
	};
	const linked = followClose(
		reviewClose(closeText(first)),
		closeText({ ...returnDay(), registry }),
	);
	expect(() => correctReview(linked, JSON.stringify(sampleCorrection))).toThrow(
		/parent/,
	);
});

it("rejects a changed source, prior decision, bank evidence or stale comparison", () => {
	const fixed = change();
	if (!fixed.revision) throw Error("missing revision");
	const text = JSON.stringify(fixed);
	for (const [from, to] of [
		["fictional-directory-08-v2", "wrong"],
		["Verify assignment", "changed"],
		["119000", "119001"],
		["8500", "5500"],
		["false", "true"],
	] as const) {
		expect(text).toContain(from);
		expect(() => reviewClose(text.replace(from, to))).toThrow();
	}
});

it.each([
	{ platform_id: "foreign" },
	{ day: "2026-03-10" },
	{ zone: "UTC" },
	{ coverage: "partial" },
])("ignores unverified next-day directory scope %o", (scope) => {
	const first = closeFixture("receipts");
	const next = returnDay();
	const reserve = "bacc_reserve";
	const number = "num_reserve";
	const transfer = "acht_reserve";
	first.movements.rows.push({
		...first.movements.rows[0],
		account_number_id: number,
		bank_account_id: reserve,
		transaction_id: transfer,
		available_amount: "80",
		available_balance: "25080",
	});
	first.movements.row_count = "8";
	Object.assign(first.today.rows[1] ?? {}, {
		transaction_count: "1",
		available_balance_credit: "80",
		available_balance_close: "25080",
	});
	next.previous = first.today;
	Object.assign(next.today.rows[1] ?? {}, {
		available_balance_open: "25080",
		available_balance_close: "25080",
	});
	first.registry?.numbers.push({
		id: number,
		bank: reserve,
		customer: "Clover",
	});
	first.registry?.references.push({
		transfer,
		number,
		customer: "Clover",
		cents: "80",
	});
	const registry = {
		platform_id: next.platform_id,
		day: next.today.from_date,
		zone: next.today.time_zone,
		coverage: "complete",
		numbers: [
			{ id: "num_a", bank: "bacc_reserve", customer: "Clover" },
			{ id: number, bank: "bacc_market", customer: "Alder" },
			{ id: "num_shared", bank: "bacc_reserve", customer: "Clover" },
		],
		references: [
			{
				transfer: "acht_1",
				customer: "Clover",
				number: "num_a",
				cents: "6000",
			},
			{ transfer: "foreign", customer: "Clover", number: "num_a", cents: "80" },
		],
		...scope,
	};
	const started = reviewClose(closeText(first));
	const result = followClose(started, closeText({ ...next, registry }));
	const absent = followClose(started, closeText(next));
	expect(result.queue).toEqual(absent.queue);
	expect(result.queue?.items[0]?.status).toBe("Returned");
	expect(result.queue?.totals).toEqual([
		{ customer: "Alder", cents: "5500" },
		{ customer: "Clover", cents: "80" },
	]);
	const corrected = correctReview(result, JSON.stringify(sampleCorrection));
	expect(corrected.queue?.totals).toEqual([
		{ customer: "Alder", cents: "8500" },
		{ customer: "Clover", cents: "80" },
	]);
	expect(reviewClose(JSON.stringify(corrected))).toEqual(corrected);
});

it("ignores a foreign expected receipt even without a parent conflict", () => {
	const next = returnDay();
	const registry = {
		platform_id: "foreign",
		day: next.today.from_date,
		zone: next.today.time_zone,
		coverage: "complete",
		numbers: [],
		references: [
			{
				transfer: "acht_1",
				customer: "Clover",
				number: "num_a",
				cents: "6000",
			},
		],
	};
	const first = reviewClose(closeText(closeFixture("receipts")));
	const result = followClose(first, closeText({ ...next, registry }));
	expect(result.queue?.items[0]?.status).toBe("Returned");
});
