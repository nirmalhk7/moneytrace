import { expect, it } from "vitest";
import { closeFixture, returnDay } from "./close-fixture";
import {
	closeText,
	followClose,
	recordDecision,
	reviewClose,
} from "./close-review";

const first = () =>
	recordDecision(reviewClose(closeText(closeFixture("receipts"))), {
		transfer: "acht_1",
		decision: "wait",
		note: "Monitor return",
	});
const pair = (day = returnDay()) => followClose(first(), closeText(day));

it("carries exact evidence across DST midnight with separate dated notes", () => {
	const result = pair();
	expect(result.accounts.map((a) => a.status)).toEqual([
		"consistent",
		"consistent",
	]);
	expect(result.queue?.items[0]).toMatchObject({
		priorRows: ["1"],
		rows: ["1"],
		status: "Returned",
	});
	expect(result.prior?.queue?.totals[0]?.cents).toBe("11500");
	expect(result.queue?.totals).toEqual([{ customer: "Alder", cents: "5500" }]);
	expect(
		result.queue?.items.filter((i) => i.status === "Suspense"),
	).toHaveLength(2);
	const saved = recordDecision(result, {
		transfer: "acht_1",
		decision: "escalate",
		note: "Review reversal",
	});
	expect(reviewClose(JSON.stringify(saved))).toEqual(saved);
	expect(saved.history?.[0]?.decision).toBe("escalate");
	expect(saved.prior?.history?.[0]?.decision).toBe("wait");
	expect(saved.payoutAuthorized).toBe(false);
	expect(() =>
		reviewClose(JSON.stringify(saved).replace("Monitor return", "Altered")),
	).toThrow();
	expect(() => followClose(saved, closeText(returnDay()))).toThrow();
});

it.each([
	{ effective_at_utc: "2026-03-09T03:59:59Z" },
	{ effective_at_utc: "2026-03-10T04:00:00Z" },
	{ account_number_id: "num_b" },
	{ available_amount: "-5999" },
	{ transaction_type: "ach.incoming_transfer.return_dishonored" },
	{ transaction_type: "ach.incoming_transfer.settled" },
	{ transaction_type: "other.stage" },
	{ bank_account_id: "bacc_reserve" },
])("withholds conflicting or out-of-day evidence %o", (change) => {
	const day = returnDay();
	day.movements.rows[0] = { ...day.movements.rows[0], ...change };
	const result = pair(day);
	expect(result.queue?.items[0]?.status).toBe("Suspense");
	expect(result.queue?.totals[0]?.cents ?? "0").not.toBe("11500");
});

it("keeps an unrelated equal return separate", () => {
	const day = returnDay();
	day.movements.rows[0] = { ...day.movements.rows[0], transaction_id: "other" };
	const result = pair(day);
	expect(result.queue?.totals[0]?.cents).toBe("11500");
	expect(result.queue?.items.at(-1)).toMatchObject({
		transfer: "other",
		status: "Suspense",
	});
});

it("refuses gaps, changed report identity, drift and missing coverage", () => {
	for (const change of [
		(day: ReturnType<typeof returnDay>) => {
			day.previous.id = "other";
		},
		(day: ReturnType<typeof returnDay>) => {
			day.today.from_date = day.today.to_date = "2026-03-10";
		},
		(day: ReturnType<typeof returnDay>) => {
			day.expectedAccounts.push("missing");
		},
		(day: ReturnType<typeof returnDay>) => {
			day.movements.id = "rpt_tx";
		},
		(day: ReturnType<typeof returnDay>) => {
			day.movements.platform_id = "other";
		},
		(day: ReturnType<typeof returnDay>) => {
			day.movements.rows = [];
		},
	]) {
		const day = returnDay();
		change(day);
		expect(() => pair(day)).toThrow();
	}
});

it("does not use a second-day mapping to repair an unknown first-day receipt", () => {
	const day = returnDay();
	const registry = closeFixture("receipts").registry;
	if (!registry) throw Error("missing sample");
	registry.day = day.today.from_date;
	registry.numbers.push({
		id: "num_unknown",
		bank: "bacc_market",
		customer: "Clover",
	});
	const result = followClose(first(), closeText({ ...day, registry }));
	expect(result.queue?.items[2]?.status).toBe("Suspense");
	expect(result.queue?.totals).toEqual([]);
});

it.each(["num_a", "num_other"])(
	"checks immutable parent for a new reserve credit on %s",
	(id) => {
		const day = returnDay();
		const bank = "bacc_reserve";
		const transfer = "acht_new";
		day.movements.rows.push({
			...day.movements.rows[0],
			transaction_id: transfer,
			transaction_type: "ach.incoming_transfer.settled",
			bank_account_id: bank,
			account_number_id: id,
			available_amount: "7000",
			available_balance: "32000",
		});
		day.movements.row_count = "2";
		Object.assign(day.today.rows[1] ?? {}, {
			transaction_count: "1",
			available_balance_credit: "7000",
			available_balance_close: "32000",
		});
		const registry = {
			platform_id: day.platform_id,
			day: day.today.from_date,
			zone: day.today.time_zone,
			coverage: "complete",
			numbers: [{ id, bank, customer: "Clover" }],
			references: [{ transfer, customer: "Clover", number: id, cents: "7000" }],
		};
		const result = followClose(first(), closeText({ ...day, registry }));
		expect(result.accounts.map((a) => a.status)).toEqual([
			"consistent",
			"consistent",
		]);
		const item = result.queue?.items.at(-1);
		if (id === "num_a") {
			expect(item?.status).toBe("Suspense");
			expect(item?.reason).toMatch(/bacc_market.*bacc_reserve/);
			expect(result.queue?.totals).toEqual([]);
		} else expect(item).toMatchObject({ status: "Attributed", amount: "7000" });
	},
);

it("explains missing transaction reports", () => {
	const data = closeFixture("clean");
	Reflect.deleteProperty(data, "movements");
	expect(() => reviewClose(closeText(data))).toThrow(/missing.*report/i);
});
