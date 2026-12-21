import { returnedEvent, settledEvent } from "./column-evidence";
import type { ColumnReportEvidence } from "./column-evidence";

export const demoExpected = {
	transferId: "acht_demo_90",
	bankAccountId: "bacc_demo_marketplace",
	amountMinor: "9000",
};

const transfer = {
	type: "CREDIT",
	sec_code: "CCD",
	id: demoExpected.transferId,
	bank_account_id: demoExpected.bankAccountId,
	amount: 9000,
};

const settled = {
	id: "evnt_demo_settled",
	type: settledEvent,
	created_at: "2026-12-17T13:30:00Z",
	data: transfer,
};

const returned = {
	id: "evnt_demo_returned",
	type: returnedEvent,
	created_at: "2026-12-18T16:25:00Z",
	data: { ...transfer, return_details: [{ return_code: "R02" }] },
};

const submitted = {
	id: "evnt_demo_submitted",
	type: "ach.outgoing_transfer.submitted",
	created_at: "2026-12-16T23:00:00Z",
	data: transfer,
};

const settlementRow: ColumnReportEvidence = {
	effective_at: settled.created_at,
	bank_account_id: demoExpected.bankAccountId,
	transaction_id: demoExpected.transferId,
	transaction_type: settledEvent,
	currency: "USD",
	available_amount: "-9000",
};

const returnRow: ColumnReportEvidence = {
	...settlementRow,
	effective_at: returned.created_at,
	transaction_type: returnedEvent,
	available_amount: "9000",
};

export const demoSteps = [
	{ title: "Match settlement", events: [settled], report: [settlementRow] },
	{
		title: "Observe late return",
		events: [settled, returned],
		report: [settlementRow],
	},
	{
		title: "Replay delayed and duplicate events",
		events: [settled, returned, submitted, settled, returned],
		report: [settlementRow],
	},
	{
		title: "Compare updated report",
		events: [settled, returned, submitted, settled, returned],
		report: [settlementRow, returnRow],
	},
];
