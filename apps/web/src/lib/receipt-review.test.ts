import { expect, it } from "vitest";
import { closeFixture } from "./close-fixture";
import { closeText, recordDecision, reviewClose } from "./close-review";
function sample() {
	const data = closeFixture("receipts");
	if (!data.registry) throw Error("missing fixture");
	return { ...data, registry: data.registry };
}
const run = (input = sample()) => reviewClose(closeText(input));

it("separates cash movement, customer evidence and returns on a balanced day", () => {
	const result = run();
	expect(result.accounts.map((a) => a.status)).toEqual([
		"consistent",
		"consistent",
	]);
	expect(result.queue?.totals).toEqual([{ customer: "Alder", cents: "11500" }]);
	expect(result.queue?.items.map((x) => x.status)).toEqual([
		"Attributed",
		"Attributed",
		"Suspense",
		"Returned",
		"Suspense",
		"Excluded",
	]);
	expect(result.queue?.items[3]?.rows).toEqual(["4", "6"]);
	expect(result.payoutAuthorized).toBe(false);
});

it("holds conflicting equal amounts and keeps missing receipts visible", () => {
	const input = sample();
	const rows = input.movements.rows;
	rows[1] = { ...rows[1], account_number_id: "num_b" };
	rows[2] = { ...rows[2], account_number_id: "num_a" };
	input.registry.references.push({
		transfer: "missing",
		customer: "Alder",
		number: "num_a",
		cents: "500",
	});
	const result = run(input);
	expect(result.accounts[0]?.status).toBe("consistent");
	expect(result.queue?.totals[0]?.cents).toBe("6000");
	expect(result.queue?.items.slice(1, 3).map((x) => x.status)).toEqual([
		"Suspense",
		"Suspense",
	]);
	expect(result.queue?.items.at(-1)).toMatchObject({
		transfer: "missing",
		rows: [],
		status: "Suspense",
	});
});

it("requires independent, complete, unambiguous day and account evidence", () => {
	for (const mutate of [
		(d: ReturnType<typeof sample>) => {
			d.registry.coverage = "partial";
		},
		(d: ReturnType<typeof sample>) => {
			d.registry.day = "2026-03-07";
		},
		(d: ReturnType<typeof sample>) => {
			d.registry.references = [];
		},
		(d: ReturnType<typeof sample>) => {
			d.registry.references.push(...d.registry.references);
		},
		(d: ReturnType<typeof sample>) => {
			d.registry.numbers = [];
		},
		(d: ReturnType<typeof sample>) => {
			d.previous.rows = [];
			d.previous.row_count = "0";
		},
	]) {
		const data = sample();
		mutate(data);
		expect(run(data).queue?.totals).toEqual([]);
	}
});

it("keeps incorrect, disputed and unpaired returns out of attribution", () => {
	for (const change of [
		{ account_number_id: "other" },
		{ available_amount: "-2999" },
		{ effective_at_utc: "2026-03-08T10:59:00Z" },
		{ transaction_type: "ach.incoming_transfer.return_contested" },
		{ transaction_type: "ach.incoming_transfer.returned_dishonored" },
		{ transaction_type: "ach.incoming_transfer.return_dishonored" },
	]) {
		const input = sample();
		input.movements.rows[5] = { ...input.movements.rows[5], ...change };
		expect(run(input).queue?.items[3]?.status).toBe("Suspense");
	}
});

it("deduplicates retries and binds the exported history to the exact inputs", () => {
	const decision = {
		transfer: "acht_3",
		decision: "wait",
		note: "Confirm receiving number",
	};
	const first = recordDecision(run(), decision);
	expect(recordDecision(first, decision)).toBe(first);
	const second = recordDecision(first, { ...decision, decision: "escalate" });
	expect(second.history).toHaveLength(2);
	expect(reviewClose(JSON.stringify(second))).toEqual(second);
	expect(() =>
		recordDecision(first, { ...decision, decision: "approve" }),
	).toThrow();
	expect(() =>
		recordDecision(first, { ...decision, transfer: "absent" }),
	).toThrow();
	const changed = structuredClone(second);
	changed.inputs.movements.rows[2] = {
		...changed.inputs.movements.rows[2],
		account_number_id: "other_unknown",
	};
	expect(() => reviewClose(JSON.stringify(changed))).toThrow(/differs/);
	expect(() =>
		reviewClose(JSON.stringify({ ...second, payoutAuthorized: true })),
	).toThrow(/differs/);
});

it("holds missing, repeated or unscoped identifiers even when cents agree", () => {
	for (const mutate of [
		(d: ReturnType<typeof sample>) => {
			Reflect.deleteProperty(d.movements.rows[0] ?? {}, "account_number_id");
		},
		(d: ReturnType<typeof sample>) => {
			Reflect.deleteProperty(d.movements.rows[0] ?? {}, "transaction_id");
		},
		(d: ReturnType<typeof sample>) => {
			Object.assign(d.movements.rows[1] ?? {}, { transaction_id: "acht_1" });
		},
		(d: ReturnType<typeof sample>) => {
			Object.assign(d.registry.numbers[0] ?? {}, { bank: "bacc_reserve" });
		},
		(d: ReturnType<typeof sample>) => {
			d.registry.platform_id = "other";
		},
	]) {
		const input = sample();
		mutate(input);
		const result = run(input);
		expect(
			result.queue?.items.find((i) => i.transfer === "acht_1")?.status,
		).toBe("Suspense");
		expect(result.payoutAuthorized).toBe(false);
	}
});

it.each(["available", "locked", "holding", "pending"])(
	"quarantines contradictory prior %s arithmetic",
	(bucket) => {
		const input = sample();
		const row = input.previous.rows[0];
		if (!row) throw Error("Missing summary");
		row[`${bucket}_balance_open`] = "1";
		const result = run(input);
		expect(result.accounts[0]?.issues.join()).toContain("rpt_07 row 1");
		expect(result.queue?.items[0]?.status).toBe("Suspense");
		expect(result.queue?.totals).toEqual([]);
	},
);
it("keeps an unrelated prior discrepancy local", () => {
	const input = sample();
	Object.assign(input.previous.rows[1] ?? {}, { available_balance_open: "1" });
	const result = run(input);
	expect(result.accounts[1]?.issues.join()).toContain("rpt_07 row 2");
	expect(result.queue?.totals[0]?.cents).toBe("11500");
});
it("shows a receiving account conflict even when a return offsets the credit", () => {
	const input = sample();
	const mapping = input.registry.numbers.find((n) => n.id === "num_b");
	if (!mapping) throw Error("Missing number");
	mapping.bank = "bacc_reserve";
	const result = run(input);
	expect(result.queue?.items[3]?.status).toBe("Suspense");
	expect(result.queue?.items[3]?.reason).toMatch(/return.*conflict/i);
	expect(result.queue?.totals[0]?.cents).toBe("11500");
});
