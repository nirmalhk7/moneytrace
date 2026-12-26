import type { ColumnObservation } from "./column-evidence";

const outgoingPrefix = "ach.outgoing_transfer.";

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
		const invalid = () =>
			new Error(
				`Outgoing ACH event ${index + 1} has invalid transfer evidence.`,
			);
		if (!nonempty(event?.id) || !validEventTimestamp(event?.created_at))
			throw invalid();
		if (!nonempty(data?.id) || !nonempty(data.bank_account_id)) throw invalid();
		if (
			typeof amount !== "number" ||
			!Number.isSafeInteger(amount) ||
			amount < 0
		)
			throw invalid();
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
