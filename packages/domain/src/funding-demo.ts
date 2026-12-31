/** A synthetic, in-memory teaching model; it does not send or authenticate events. */
export type FundingEvent = {
	id: string;
	transferId: string;
	amount: bigint;
	kind: "pending" | "settled" | "returned";
};

export function fundingEvidence(events: readonly FundingEvent[]) {
	const byId = new Map<string, FundingEvent>();
	let conflict = false;
	for (const event of events) {
		const previous = byId.get(event.id);
		if (
			previous &&
			(previous.kind !== event.kind ||
				previous.transferId !== event.transferId ||
				previous.amount !== event.amount)
		)
			conflict = true;
		else if (!previous) byId.set(event.id, event);
	}
	const unique = [...byId.values()];
	if (
		unique.some(
			(event) =>
				event.transferId !== "acht_synthetic_debit" || event.amount !== 10000n,
		)
	)
		conflict = true;
	const returned = unique.some((event) => event.kind === "returned");
	const settled = unique.some((event) => event.kind === "settled");
	const pending = unique.some((event) => event.kind === "pending");
	const status = conflict
		? "review"
		: returned
			? "returned"
			: settled
				? "available"
				: pending
					? "pending"
					: "awaiting";
	return {
		status,
		uniqueEvents: unique.length,
		duplicates: events.length - unique.length,
		eligible: status === "available",
	};
}

export type ReserveAction = "none" | "hold" | "cancel";
export function syntheticBalances(
	events: readonly FundingEvent[],
	reserve: ReserveAction,
	payout: boolean,
) {
	const evidence = fundingEvidence(events);
	if (reserve !== "none" && !evidence.eligible)
		throw new Error("Funds are not available for a reserve hold.");
	if (payout && !evidence.eligible)
		throw new Error("Funding evidence does not permit a payout.");
	const pending = evidence.status === "pending" ? 10000n : 0n;
	const funded = evidence.eligible ? 10000n : 0n;
	const holding = reserve === "hold" ? 2000n : 0n;
	const paid = payout ? 7000n : 0n;
	const available = funded - holding - paid;
	if (available < 0n || available + holding + paid !== funded)
		throw new Error("Synthetic balance invariant failed.");
	return { ...evidence, pending, available, holding, paid };
}
