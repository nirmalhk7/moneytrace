import type { EvidenceRow } from "./close-fixture";

export type Registry = {
	platform_id: string;
	day: string;
	zone: string;
	coverage: string;
	numbers: { id: string; bank: string; customer: string }[];
	references: {
		transfer: string;
		number: string;
		customer: string;
		cents: string;
	}[];
};

function incoming(
	transfer: string,
	number: string,
	amount: string,
	balance: string,
	hour: string,
): EvidenceRow {
	return {
		bank_account_id: "bacc_market",
		account_number_id: number,
		currency: "USD",
		transaction_id: transfer,
		transaction_type: "ach.incoming_transfer.settled",
		effective_at_utc: `2026-03-08T${hour}:00:00Z`,
		available_amount: amount,
		available_balance: balance,
		pending_amount: "0",
		pending_balance: "0",
		holding_amount: "0",
		holding_balance: "0",
		locked_amount: "0",
		locked_balance: "0",
	};
}

export function receiptSample() {
	const registry: Registry = {
		platform_id: "fictional_market",
		day: "2026-03-08",
		zone: "America/New_York",
		coverage: "complete",
		numbers: [
			{ id: "num_a", bank: "bacc_market", customer: "Alder" },
			{ id: "num_b", bank: "bacc_market", customer: "Clover" },
			{ id: "num_shared", bank: "bacc_market", customer: "Alder" },
			{ id: "num_shared", bank: "bacc_market", customer: "Clover" },
		],
		references: [
			{ transfer: "acht_1", number: "num_a", customer: "Alder", cents: "6000" },
			{ transfer: "acht_2", number: "num_a", customer: "Alder", cents: "5500" },
			{
				transfer: "acht_3",
				number: "num_b",
				customer: "Clover",
				cents: "5500",
			},
			{
				transfer: "acht_4",
				number: "num_b",
				customer: "Clover",
				cents: "3000",
			},
			{
				transfer: "acht_5",
				number: "num_shared",
				customer: "Alder",
				cents: "3000",
			},
		],
	};
	return {
		registry,
		rows: [
			incoming("acht_1", "num_a", "6000", "106000", "08"),
			incoming("acht_2", "num_a", "5500", "111500", "09"),
			incoming("acht_3", "num_unknown", "5500", "117000", "10"),
			incoming("acht_4", "num_b", "3000", "120000", "11"),
			incoming("acht_5", "num_shared", "3000", "123000", "12"),
			{
				...incoming("acht_4", "num_b", "-3000", "120000", "13"),
				transaction_type: "ach.incoming_transfer.returned",
			},
			incoming("acht_6", "num_b", "-1000", "119000", "14"),
		],
	};
}

export const sampleCorrection = {
	platform_id: "fictional_market",
	day: "2026-03-08",
	zone: "America/New_York",
	coverage: "complete",
	source: "fictional-directory-08-v2",
	reason: "Remove duplicate Clover assignment from the March 8 register.",
	numbers: [{ id: "num_shared", bank: "bacc_market", customer: "Alder" }],
};
