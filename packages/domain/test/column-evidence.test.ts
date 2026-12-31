import { describe, expect, it } from "vitest";

import {
	demoExpected,
	demoSteps,
	parseColumnEvents,
	traceColumnEvidence,
} from "../src";

const fixture = demoSteps[3];
if (!fixture) throw new Error("Missing return replay fixture.");
const events = parseColumnEvents(JSON.stringify(fixture.events));
const [settled] = events;
const [settlementRow, returnRow] = fixture.report;
const [settlementPayload] = fixture.events;
if (!settled || !settlementRow || !returnRow || !settlementPayload) {
	throw new Error("Incomplete return replay fixture.");
}

describe("Column evidence replay", () => {
	it("shows a late return before the report provides corroboration", () => {
		const settled = traceColumnEvidence(
			demoExpected,
			events.slice(0, 1),
			fixture.report.slice(0, 1),
		);
		expect(settled.status).toBe("Settlement observed");
		const returned = traceColumnEvidence(
			demoExpected,
			events,
			fixture.report.slice(0, 1),
		);
		expect(returned.status).toBe("Return observed");
		expect(returned.stages[1]?.result).toBe(
			"Event found · no corresponding row in this report",
		);
	});

	it("reconstructs the same outcome with out-of-order deliveries and duplicate IDs", () => {
		const result = traceColumnEvidence(demoExpected, events, fixture.report);
		const reversed = traceColumnEvidence(
			demoExpected,
			[...events].reverse(),
			fixture.report,
		);
		expect(
			result.deliveries.filter(
				({ disposition }) => disposition === "duplicate",
			),
		).toHaveLength(2);
		expect(result.timeline).toHaveLength(3);
		expect(reversed.timeline).toEqual(result.timeline);
		expect(reversed.stages).toEqual(result.stages);
		expect(result.stages.map(({ result }) => result)).toEqual([
			"Event and report row correlate",
			"Event and report row correlate",
		]);
	});

	it("surfaces conflicting event IDs, including a changed transfer ID", () => {
		const result = traceColumnEvidence(
			demoExpected,
			[...events, { ...settled, transferId: "different transfer" }],
			fixture.report,
		);
		expect(result.status).toBe("Review event evidence");
		expect(result.disputedEventIds).toEqual([settled.id]);
		expect(result.stages[0]?.events).toHaveLength(0);
	});

	it.each([
		[{ available_amount: "9000" }, "Report available balance change differs"],
		[{ bank_account_id: "wrong account" }, "Report bank account differs"],
		[{ currency: "CAD" }, "Report row uses a different currency"],
	] as const)(
		"keeps contradictory report evidence unresolved",
		(change, expected) => {
			const result = traceColumnEvidence(demoExpected, events, [
				{ ...settlementRow, ...change },
				returnRow,
			]);
			expect(result.stages[0]?.result).toBe(expected);
		},
	);

	it("does not count duplicate report rows as independent corroboration", () => {
		const result = traceColumnEvidence(demoExpected, events, [
			...fixture.report,
			settlementRow,
		]);
		expect(result.stages[0]?.result).toBe("Multiple observations · review");
		expect(result.stages[0]?.rows.map(({ rowNumber }) => rowNumber)).toEqual([
			1, 3,
		]);
	});

	it("accepts Column delivery history exports and rejects unsafe numeric amounts", () => {
		expect(
			parseColumnEvents(
				JSON.stringify({
					webhook_deliveries: fixture.events.map((event) => ({ event })),
				}),
			),
		).toEqual(events);
		const event = settlementPayload;
		expect(() =>
			parseColumnEvents(
				JSON.stringify([
					{
						...event,
						data: { ...event.data, amount: Number.MAX_SAFE_INTEGER + 1 },
					},
				]),
			),
		).toThrow("invalid transfer evidence");
	});

	it("distinguishes ACH debits from outgoing credit payouts", () => {
		const result = traceColumnEvidence(
			demoExpected,
			events.map((event) => ({ ...event, direction: "debit" })),
			fixture.report,
		);
		expect(result.status).toBe("Review event evidence");
		expect(result.stages[0]?.result).toBe(
			"Event does not identify an ACH credit",
		);
	});
});
