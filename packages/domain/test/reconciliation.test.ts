import { describe, expect, it } from "vitest";

import * as domain from "../src/index";

interface ExpectedTransfer {
	transferId: string;
	amountMinor: string;
	status: "submitted" | "settled" | "returned";
	settlementLedgerEntryPresent: boolean;
	returnLedgerEntryPresent: boolean;
}

interface ReportTransaction {
	transactionId: string;
	transactionType: string;
	amountMinor: string;
}

interface Finding {
	transactionId: string;
	classification:
		| "matched"
		| "pending"
		| "returned"
		| "untracked_transaction"
		| "missing_ledger_entry"
		| "missing_bank_transaction"
		| "duplicate_report_transaction"
		| "amount_mismatch";
	expectedAmountMinor?: string;
	observedAmountMinor?: string;
	duplicateCount?: number;
}

const reconcileSettlement = (
	domain as unknown as {
		reconcileSettlement?: (
			expected: ExpectedTransfer[],
			report: ReportTransaction[],
		) => Finding[];
	}
).reconcileSettlement;

describe("settlement reconciliation", () => {
	const payout: domain.ExpectedTransfer = {
		transferId: "acht_synthetic",
		amountMinor: "9000",
		status: "settled",
		settlementLedgerEntryPresent: true,
		returnLedgerEntryPresent: false,
	};
	const reportRow = (transactionType: string, amountMinor: string) => ({
		transactionId: payout.transferId,
		transactionType,
		amountMinor,
	});

	it.each([
		["ach.incoming_transfer.settled", "9000"],
		["ach.outgoing_transfer.submitted", "-9000"],
		["ach.outgoing_transfer.canceled", "9000"],
		[" ", "-9000"],
	])("does not count %s as settlement evidence", (type, cents) => {
		expect(
			domain
				.reconcileSettlement([payout], [reportRow(type, cents)])
				.map(({ classification }) => classification)
				.sort(),
		).toEqual(["missing_bank_transaction", "unexpected_transaction_type"]);
	});

	it("checks signed settlement and return amounts and keeps conflicting copies unresolved", () => {
		const settled = (cents: string) =>
			reportRow("ach.outgoing_transfer.settled", cents);
		const returned = (cents: string) =>
			reportRow("ach.outgoing_transfer.returned", cents);
		const late = {
			...payout,
			status: "returned",
			returnLedgerEntryPresent: true,
		} as const;
		expect(
			domain.reconcileSettlement([payout], [settled("-9000")])[0]
				?.classification,
		).toBe("matched");
		expect(
			domain.reconcileSettlement([payout], [settled("9000")])[0]
				?.classification,
		).toBe("amount_mismatch");
		expect(
			domain.reconcileSettlement([late], [returned("9000")])[0]?.classification,
		).toBe("returned");
		expect(
			domain.reconcileSettlement([late], [returned("-9000")])[0]
				?.classification,
		).toBe("amount_mismatch");
		expect(
			domain
				.reconcileSettlement([late], [settled("-9000")])
				.map(({ classification }) => classification),
		).toContain("missing_bank_transaction");
		const duplicate = [returned("9000"), returned("-9000")];
		const findings = domain.reconcileSettlement([late], duplicate);
		expect(findings).toEqual(
			domain.reconcileSettlement([late], [...duplicate].reverse()),
		);
		expect(findings.map(({ classification }) => classification)).toEqual([
			"amount_mismatch",
			"duplicate_report_transaction",
		]);
		const early = { ...late, settlementLedgerEntryPresent: false };
		expect(
			domain.reconcileSettlement([early], [returned("-9000")])[0]
				?.classification,
		).toBe("returned");
	});

	it("never reports a match when a duplicate settlement disagrees", () => {
		const transferId = "conflicting_settlement";
		const findings = domain.reconcileSettlement(
			[
				{
					transferId,
					amountMinor: "500",
					status: "settled",
					settlementLedgerEntryPresent: true,
					returnLedgerEntryPresent: false,
				},
			],
			["-500", "-499", "-499", "-501"].map((amountMinor) => ({
				transactionId: transferId,
				transactionType: "ach.outgoing_transfer.settled",
				amountMinor,
			})),
		);
		expect(
			findings.map(({ classification, observedAmountMinor }) => [
				classification,
				observedAmountMinor,
			]),
		).toEqual([
			["amount_mismatch", "-499"],
			["amount_mismatch", "-501"],
			["duplicate_report_transaction", undefined],
		]);
	});

	it("matches report rows and identifies each payout discrepancy", () => {
		expect(typeof reconcileSettlement).toBe("function");
		if (!reconcileSettlement) return;

		const findings = reconcileSettlement(
			[
				{
					transferId: "acht_matched",
					amountMinor: "27000",
					status: "settled",
					settlementLedgerEntryPresent: true,
					returnLedgerEntryPresent: false,
				},
				{
					transferId: "acht_missing_ledger",
					amountMinor: "1000",
					status: "settled",
					settlementLedgerEntryPresent: false,
					returnLedgerEntryPresent: false,
				},
				{
					transferId: "acht_missing_report",
					amountMinor: "5000",
					status: "settled",
					settlementLedgerEntryPresent: true,
					returnLedgerEntryPresent: false,
				},
				{
					transferId: "acht_pending",
					amountMinor: "1200",
					status: "submitted",
					settlementLedgerEntryPresent: false,
					returnLedgerEntryPresent: false,
				},
				{
					transferId: "acht_mismatch",
					amountMinor: "6000",
					status: "settled",
					settlementLedgerEntryPresent: true,
					returnLedgerEntryPresent: false,
				},
				{
					transferId: "acht_returned",
					amountMinor: "3000",
					status: "returned",
					settlementLedgerEntryPresent: true,
					returnLedgerEntryPresent: true,
				},
				{
					transferId: "acht_stale_submission",
					amountMinor: "4000",
					status: "submitted",
					settlementLedgerEntryPresent: false,
					returnLedgerEntryPresent: false,
				},
			],
			[
				{
					transactionId: "acht_matched",
					transactionType: "ach.outgoing_transfer.settled",
					amountMinor: "-27000",
				},
				{
					transactionId: "acht_matched",
					transactionType: "ach.outgoing_transfer.settled",
					amountMinor: "-27000",
				},
				{
					transactionId: "acht_missing_ledger",
					transactionType: "ach.outgoing_transfer.settled",
					amountMinor: "-1000",
				},
				{
					transactionId: "acht_mismatch",
					transactionType: "ach.outgoing_transfer.settled",
					amountMinor: "-5999",
				},
				{
					transactionId: "acht_returned",
					transactionType: "ach.outgoing_transfer.returned",
					amountMinor: "3000",
				},
				{
					transactionId: "acht_stale_submission",
					transactionType: "ach.outgoing_transfer.settled",
					amountMinor: "-4000",
				},
				{
					transactionId: "acht_external",
					transactionType: "ach.incoming_transfer.settled",
					amountMinor: "9000",
				},
			],
		);

		expect(findings).toEqual([
			{
				transactionId: "acht_external",
				classification: "untracked_transaction",
				observedAmountMinor: "9000",
			},
			{
				transactionId: "acht_matched",
				classification: "duplicate_report_transaction",
				duplicateCount: 2,
			},
			{
				transactionId: "acht_matched",
				classification: "matched",
				expectedAmountMinor: "27000",
				observedAmountMinor: "-27000",
			},
			{
				transactionId: "acht_mismatch",
				classification: "amount_mismatch",
				expectedAmountMinor: "6000",
				observedAmountMinor: "-5999",
			},
			{
				transactionId: "acht_missing_ledger",
				classification: "missing_ledger_entry",
				expectedAmountMinor: "1000",
				observedAmountMinor: "-1000",
			},
			{
				transactionId: "acht_missing_report",
				classification: "missing_bank_transaction",
				expectedAmountMinor: "5000",
			},
			{
				transactionId: "acht_pending",
				classification: "pending",
				expectedAmountMinor: "1200",
			},
			{
				transactionId: "acht_returned",
				classification: "returned",
				expectedAmountMinor: "3000",
				observedAmountMinor: "3000",
			},
			{
				transactionId: "acht_stale_submission",
				classification: "missing_ledger_entry",
				expectedAmountMinor: "4000",
				observedAmountMinor: "-4000",
			},
		]);
	});
});
