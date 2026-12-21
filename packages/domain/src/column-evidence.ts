export interface ColumnReportEvidence {
	effective_at: string;
	bank_account_id: string;
	transaction_id: string;
	transaction_type: string;
	currency: string;
	available_amount: string;
}

export const settledEvent = "ach.outgoing_transfer.settled";
export const returnedEvent = "ach.outgoing_transfer.returned";
const outgoingPrefix = "ach.outgoing_transfer.";

export type ColumnPayoutReference = {
	transferId: string;
	bankAccountId: string;
	amountMinor: string;
};

export type ColumnObservation = {
	id: string;
	type: string;
	createdAt: string;
	transferId: string;
	bankAccountId: string;
	amountMinor: string;
	returnCodes: string[];
	direction: string;
};

export function parseColumnEvents(text: string): ColumnObservation[] {
	const parsed: unknown = JSON.parse(text);
	const deliveries = record(parsed)?.webhook_deliveries;
	const events: unknown = Array.isArray(deliveries)
		? deliveries.map((delivery: unknown) => record(delivery)?.event)
		: (record(parsed)?.events ?? parsed);
	if (!Array.isArray(events)) {
		throw new Error(
			"Choose an array of Column events or a Column JSON response.",
		);
	}
	return events.flatMap((value: unknown, index: number) => {
		const event = record(value);
		const type = event?.type;
		if (typeof type !== "string") {
			throw new Error(`Event ${index + 1} needs a type.`);
		}
		if (!type.startsWith(outgoingPrefix)) return [];
		const data = record(event?.data);
		const amount = data?.amount;
		if (
			!nonempty(event?.id) ||
			!validEventTimestamp(event?.created_at) ||
			!nonempty(data?.id) ||
			!nonempty(data.bank_account_id) ||
			typeof amount !== "number" ||
			!Number.isSafeInteger(amount) ||
			amount < 0
		) {
			throw new Error(
				`Outgoing ACH event ${index + 1} has invalid transfer evidence.`,
			);
		}
		const details = Array.isArray(data.return_details)
			? data.return_details
			: [];
		const codes = details
			.map((detail: unknown) => record(detail)?.return_code)
			.filter(nonempty);
		return [
			{
				id: event.id,
				type,
				createdAt: new Date(event.created_at).toISOString(),
				transferId: data.id,
				bankAccountId: data.bank_account_id,
				amountMinor: String(amount),
				direction: typeof data.type === "string" ? data.type.toLowerCase() : "",
				returnCodes: [...new Set(codes)].sort(),
			},
		];
	});
}

function record(value: unknown): Record<string, unknown> | undefined {
	if (typeof value === "object" && value !== null && !Array.isArray(value)) {
		return value as Record<string, unknown>;
	}
	return undefined;
}

function nonempty(value: unknown): value is string {
	return typeof value === "string" && value.trim().length > 0;
}

function validEventTimestamp(value: unknown): value is string {
	return (
		typeof value === "string" &&
		/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
			value,
		) &&
		Number.isFinite(Date.parse(value))
	);
}

export function traceColumnEvidence(
	expected: ColumnPayoutReference,
	delivered: readonly ColumnObservation[],
	report: readonly ColumnReportEvidence[],
) {
	const { timeline, deliveries, disputedEventIds } = orderDeliveries(
		expected.transferId,
		delivered,
	);
	const reportRows = report.flatMap((row, index) =>
		row.transaction_id === expected.transferId
			? [{ ...row, rowNumber: index + 1 }]
			: [],
	);
	const stages = [settledEvent, returnedEvent]
		.map((type) => ({
			type,
			events: timeline.filter((event) => event.type === type),
			rows: reportRows.filter((row) => row.transaction_type === type),
		}))
		.map((stage) => ({ ...stage, result: compareStage(expected, stage) }));
	const settlement = timeline.find((event) => event.type === settledEvent);
	const returned = timeline.find((event) => event.type === returnedEvent);
	const reviewReasons = [];
	if (disputedEventIds.length > 0)
		reviewReasons.push("One or more event IDs have conflicting evidence.");
	if (timeline.some((event) => event.direction !== "credit")) {
		reviewReasons.push("An event does not identify an outgoing ACH credit.");
	}
	if (
		timeline.some((event) => event.bankAccountId !== expected.bankAccountId)
	) {
		reviewReasons.push("An event names a different bank account.");
	}
	if (timeline.some((event) => event.amountMinor !== expected.amountMinor)) {
		reviewReasons.push("An event amount differs from the expected payout.");
	}
	if (
		timeline.some((event) =>
			["return_dishonored", "return_contested", "canceled", "reversed"].some(
				(state) => event.type === outgoingPrefix + state,
			),
		)
	) {
		reviewReasons.push(
			"A cancellation, reversal, or return dispute needs separate review.",
		);
	}
	if (settlement && returned && returned.createdAt <= settlement.createdAt) {
		reviewReasons.push(
			"Event timestamps do not establish settlement before return.",
		);
	}
	if (stages.some((stage) => stage.events.length > 1)) {
		reviewReasons.push("Multiple event IDs describe the same stage.");
	}
	const status =
		reviewReasons.length > 0
			? "Review event evidence"
			: returned
				? "Return observed"
				: settlement
					? "Settlement observed"
					: "Awaiting settlement evidence";
	return {
		version: 1,
		expected,
		status,
		timeline,
		reviewReasons,
		deliveries,
		disputedEventIds,
		reportRows,
		stages,
	};
}

function orderDeliveries(
	transferId: string,
	delivered: readonly ColumnObservation[],
) {
	// Check every copy of a selected event ID, including copies claiming a
	// different transfer ID. A conflicting ID cannot establish either state.
	const selectedIds = new Set(
		delivered
			.filter((event) => event.transferId === transferId)
			.map((event) => event.id),
	);
	const seen = new Map<string, ColumnObservation>();
	const disputed = new Set<string>();
	const deliveries = delivered.flatMap((event, index) => {
		if (!selectedIds.has(event.id)) return [];
		const delivery = { ...event, deliveryPosition: index + 1 };
		let disposition = "conflicting event ID";
		const previous = seen.get(event.id);
		if (!previous) {
			seen.set(event.id, event);
			disposition = "first seen";
		} else if (JSON.stringify(previous) === JSON.stringify(event)) {
			disposition = "duplicate";
		} else {
			disputed.add(event.id);
		}
		return [{ ...delivery, disposition }];
	});
	const timeline = [...seen.values()]
		.filter((event) => !disputed.has(event.id))
		.sort(
			(left, right) =>
				left.createdAt.localeCompare(right.createdAt) ||
				left.id.localeCompare(right.id),
		);
	return { timeline, deliveries, disputedEventIds: [...disputed].sort() };
}

type ReportEvidence = ColumnReportEvidence & { rowNumber: number };

function compareStage(
	expected: ColumnPayoutReference,
	stage: { type: string; events: ColumnObservation[]; rows: ReportEvidence[] },
): string {
	if (stage.events.length > 1 || stage.rows.length > 1)
		return "Multiple observations · review";
	const event = stage.events[0];
	const row = stage.rows[0];
	if (!event)
		return row ? "Report row without event evidence" : "No evidence supplied";
	if (event.direction !== "credit")
		return "Event does not identify an ACH credit";
	if (event.bankAccountId !== expected.bankAccountId)
		return "Event bank account differs";
	if (event.amountMinor !== expected.amountMinor)
		return "Event payout amount differs";
	if (!row) return "Event found · no corresponding row in this report";
	if (row.bank_account_id !== expected.bankAccountId)
		return "Report bank account differs";
	if (row.currency !== "USD") return "Report row uses a different currency";
	const expectedChange =
		stage.type === returnedEvent
			? BigInt(expected.amountMinor)
			: -BigInt(expected.amountMinor);
	if (BigInt(row.available_amount) !== expectedChange)
		return "Report available balance change differs";
	return "Event and report row correlate";
}

export interface ColumnReturnReplay {
	expected: ColumnPayoutReference;
	deliveries: Array<{
		event: ColumnObservation;
		deliveredAt: string;
		decision: "applied" | "duplicate" | "older_observation";
	}>;
	report: ColumnReportEvidence[];
	attemptStatus: string;
	attemptCount: number;
	returnCode: string;
	obligationStatus: string;
}
