import type { Overview } from "../types";

export function parseOverview(data: Overview): Overview {
	const arrays = [
		data?.contractors,
		data?.jobs,
		data?.obligations,
		data?.batches,
	];
	const balances = data?.balances;
	const amounts = [
		balances?.bankCash,
		balances?.availableCash,
		balances?.unallocatedFunds,
		balances?.outstandingPayables,
		balances?.moneyInTransit,
	];
	const validAmounts = amounts.every(
		(amount) => typeof amount === "string" && /^-?\d+$/.test(amount),
	);
	if (
		!arrays.every(Array.isArray) ||
		!validAmounts ||
		!["replay", "column"].includes(data?.bankMode)
	) {
		throw new Error("Overview response is incomplete. Try refreshing.");
	}
	return data;
}
