import { type Registry, receiptSample } from "./receipt-fixture";
export const buckets = ["available", "pending", "locked", "holding"] as const;
export type EvidenceRow = Record<string, string>;

function summary(id: string, available: string): EvidenceRow {
	const row: EvidenceRow = {
		bank_account_id: id,
		currency: "USD",
		transaction_count: "0",
	};
	for (const bucket of buckets) {
		const prefix = `${bucket}_balance_`;
		row[`${prefix}open`] = row[`${prefix}close`] =
			bucket === "available" ? available : "0";
		row[`${prefix}credit`] = row[`${prefix}debit`] = "0";
	}
	return row;
}

function movement(time: string, amount: string, balance: string): EvidenceRow {
	const row: EvidenceRow = {
		bank_account_id: "bacc_market",
		currency: "USD",
		transaction_id: "acht_sample",
		transaction_type: amount.startsWith("-")
			? "ach.outgoing_transfer.settled"
			: "ach.outgoing_transfer.returned",
		effective_at_utc: `2026-03-08T${time}:00Z`,
	};
	for (const bucket of buckets) {
		row[`${bucket}_amount`] = bucket === "available" ? amount : "0";
		row[`${bucket}_balance`] = bucket === "available" ? balance : "0";
	}
	return row;
}

function report(id: string, type: string, date: string, rows: EvidenceRow[]) {
	return {
		id,
		type,
		from_date: date,
		to_date: date,
		time_zone: "America/New_York",
		status: "completed",
		platform_id: "fictional_market",
		coverage: "all_accounts",
		row_count: String(rows.length),
		rows,
	};
}

export function closeFixture(scenario = "gap") {
	const market = summary(
		"bacc_market",
		scenario === "gap" ? "100001" : "100000",
	);
	const quiet = summary("bacc_reserve", "25000");
	const previous = report("rpt_07", "bank_account_summary", "2026-03-07", [
		market,
		quiet,
	]);
	const today = report("rpt_08", "bank_account_summary", "2026-03-08", [
		{
			...market,
			available_balance_open: "100000",
			available_balance_close: "100000",
			transaction_count: "2",
			available_balance_credit: "9000",
			available_balance_debit: "-9000",
		},
		{
			...quiet,
			available_balance_open: "25000",
			available_balance_close: "25000",
		},
	]);
	const movements = report("rpt_tx", "bank_account_transaction", "2026-03-08", [
		movement("06:30", "-9000", "91000"),
		movement("07:30", "9000", "100000"),
	]);
	if (scenario === "partial") movements.rows.pop();
	if (scenario === "omitted") {
		movements.rows = [];
		movements.row_count = "0";
	}
	const packet: {
		previous: typeof previous;
		today: typeof today;
		movements: typeof movements;
		registry?: Registry;
		platform_id: string;
		expectedAccounts: string[];
	} = {
		previous,
		today,
		movements,
		platform_id: "fictional_market",
		expectedAccounts: ["bacc_market", "bacc_reserve"],
	};
	if (scenario === "receipts") {
		const { registry, rows } = receiptSample();
		packet.registry = registry;
		movements.rows = rows;
		movements.row_count = "7";
		today.rows[0] = {
			...market,
			transaction_count: "7",
			available_balance_credit: "23000",
			available_balance_debit: "-4000",
			available_balance_close: "119000",
		};
	}
	return packet;
}

// A second complete day reuses the previous summary, including its ID.
export function returnDay() {
	const first = closeFixture("receipts");
	const day = "2026-03-09";
	const market = {
		...summary("bacc_market", "119000"),
		available_balance_close: "113000",
		available_balance_debit: "-6000",
		transaction_count: "1",
	};
	const reversal = {
		...movement("04:00", "-6000", "113000"),
		transaction_id: "acht_1",
		transaction_type: "ach.incoming_transfer.returned",
		account_number_id: "num_a",
		effective_at_utc: `${day}T04:00:00Z`,
	};
	return {
		platform_id: first.platform_id,
		expectedAccounts: first.expectedAccounts,
		previous: first.today,
		today: report("rpt_09", "bank_account_summary", day, [
			market,
			summary("bacc_reserve", "25000"),
		]),
		movements: report("rpt_tx_09", "bank_account_transaction", day, [reversal]),
	};
}
