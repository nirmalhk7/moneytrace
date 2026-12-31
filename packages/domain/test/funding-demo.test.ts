import { describe, expect, it } from "vitest";
import {
	type FundingEvent,
	fundingEvidence,
	syntheticBalances,
} from "../src/funding-demo";

const pending: FundingEvent = {
	id: "event-pending",
	transferId: "acht_synthetic_debit",
	amount: 10000n,
	kind: "pending",
};
const settled: FundingEvent = {
	...pending,
	id: "event-settled",
	kind: "settled",
};
const returned: FundingEvent = {
	...pending,
	id: "event-returned",
	kind: "returned",
};

describe("synthetic funding and reserve evidence", () => {
	it("does not make pending funds available or permit a payout", () => {
		expect(syntheticBalances([pending], "none", false)).toMatchObject({
			pending: 10000n,
			available: 0n,
			eligible: false,
		});
		expect(() => syntheticBalances([pending], "none", true)).toThrow();
	});
	it("handles duplicate and reordered events, and a return blocks payout", () => {
		expect(fundingEvidence([settled, pending, settled])).toMatchObject({
			status: "available",
			uniqueEvents: 2,
			duplicates: 1,
		});
		expect(fundingEvidence([returned, settled, pending])).toMatchObject({
			status: "returned",
			eligible: false,
		});
		expect(() =>
			syntheticBalances([returned, settled], "none", true),
		).toThrow();
	});
	it("fails closed on conflicting event IDs or mismatched amounts", () => {
		expect(
			fundingEvidence([settled, { ...settled, kind: "returned" }]).status,
		).toBe("review");
		expect(fundingEvidence([{ ...settled, amount: 9999n }]).eligible).toBe(
			false,
		);
	});
	it("conserves funds across a hold, cancellation and simulated payout", () => {
		expect(syntheticBalances([settled], "hold", false)).toMatchObject({
			available: 8000n,
			holding: 2000n,
			paid: 0n,
		});
		expect(syntheticBalances([settled], "cancel", true)).toMatchObject({
			available: 3000n,
			holding: 0n,
			paid: 7000n,
		});
	});
});
