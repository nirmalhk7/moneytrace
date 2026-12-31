import { returnedEvent, settledEvent } from "./column-evidence";

export interface ExpectedTransfer {
	transferId: string;
	amountMinor: string;
	status: "submitted" | "settled" | "returned";
	settlementLedgerEntryPresent: boolean;
	returnLedgerEntryPresent: boolean;
}

export interface ReportTransaction {
	transactionId: string;
	transactionType: string;
	amountMinor: string;
}

export type ReconciliationClassification =
	| "matched"
	| "pending"
	| "returned"
	| "untracked_transaction"
	| "missing_ledger_entry"
	| "missing_bank_transaction"
	| "duplicate_report_transaction"
	| "amount_mismatch"
	| "unexpected_transaction_type";

export interface ReconciliationFinding {
	transactionId: string;
	classification: ReconciliationClassification;
	expectedAmountMinor?: string;
	observedAmountMinor?: string;
	duplicateCount?: number;
}

export function reconcileSettlement(
	expected: readonly ExpectedTransfer[],
	report: readonly ReportTransaction[],
): ReconciliationFinding[] {
	const expectedById = new Map(
		expected.map((transfer) => [transfer.transferId, transfer]),
	);
	const findings: ReconciliationFinding[] = [];
	const observedTransferIds = new Set<string>();
	for (const transactions of groupTransactions(report).values()) {
		const transaction = transactions[0];
		if (!transaction) continue;
		const transfer = expectedById.get(transaction.transactionId);
		findings.push(...classifyReportGroup(transaction, transactions, transfer));
		if (
			transfer &&
			describesExpectedStage(transaction.transactionType, transfer)
		) {
			observedTransferIds.add(transaction.transactionId);
		}
	}

	findings.push(...classifyMissingTransfers(expected, observedTransferIds));

	return findings.sort(
		(left, right) =>
			left.transactionId.localeCompare(right.transactionId) ||
			left.classification.localeCompare(right.classification) ||
			(left.observedAmountMinor ?? "").localeCompare(
				right.observedAmountMinor ?? "",
			),
	);
}

function groupTransactions(
	report: readonly ReportTransaction[],
): Map<string, ReportTransaction[]> {
	const groups = new Map<string, ReportTransaction[]>();
	for (const transaction of report) {
		const key = `${transaction.transactionId}\u0000${transaction.transactionType}`;
		const group = groups.get(key) ?? [];
		group.push(transaction);
		groups.set(key, group);
	}
	return groups;
}

function classifyReportGroup(
	transaction: ReportTransaction,
	transactions: readonly ReportTransaction[],
	transfer: ExpectedTransfer | undefined,
): ReconciliationFinding[] {
	const classified = [
		...new Set(transactions.map((row) => row.amountMinor)),
	].map((amountMinor) =>
		classifyTransaction({ ...transaction, amountMinor }, transfer),
	);
	if (transactions.length === 1) return classified;

	// Conflicting copies cannot establish a match, even when one amount is right.
	const mismatches = classified.filter(
		(row) => row.classification === "amount_mismatch",
	);
	return [
		{
			transactionId: transaction.transactionId,
			classification: "duplicate_report_transaction",
			duplicateCount: transactions.length,
		},
		...(mismatches.length ? mismatches : classified),
	];
}

function describesExpectedStage(
	type: string,
	transfer: ExpectedTransfer,
): boolean {
	if (transfer.status === "settled") return type === settledEvent;
	if (transfer.status === "returned") return type === returnedEvent;
	return type === settledEvent || type === returnedEvent;
}

function classifyTransaction(
	transaction: ReportTransaction,
	transfer: ExpectedTransfer | undefined,
): ReconciliationFinding {
	const base = {
		transactionId: transaction.transactionId,
		observedAmountMinor: transaction.amountMinor,
	};
	if (!transfer) return { ...base, classification: "untracked_transaction" };

	const result = { ...base, expectedAmountMinor: transfer.amountMinor };
	const isReturn = transaction.transactionType === returnedEvent;
	const settledBefore =
		transfer.status === "settled" || transfer.settlementLedgerEntryPresent;
	if (
		!isReturn &&
		(transaction.transactionType !== settledEvent ||
			(transfer.status === "returned" && !settledBefore))
	) {
		return { ...result, classification: "unexpected_transaction_type" };
	}

	// Preserve the pre-settlement return report convention. A return after a
	// settlement reverses its bank debit and therefore needs a positive amount.
	const expected = BigInt(transfer.amountMinor);
	const signedExpected = isReturn && settledBefore ? expected : -expected;
	if (BigInt(transaction.amountMinor) !== signedExpected) {
		return { ...result, classification: "amount_mismatch" };
	}

	const journalPresent = isReturn
		? transfer.returnLedgerEntryPresent
		: transfer.settlementLedgerEntryPresent;
	return {
		...result,
		classification: journalPresent
			? isReturn
				? "returned"
				: "matched"
			: "missing_ledger_entry",
	};
}

function classifyMissingTransfers(
	expected: readonly ExpectedTransfer[],
	observedIds: ReadonlySet<string>,
): ReconciliationFinding[] {
	return expected
		.filter((transfer) => !observedIds.has(transfer.transferId))
		.map((transfer) => ({
			transactionId: transfer.transferId,
			expectedAmountMinor: transfer.amountMinor,
			classification:
				transfer.status === "submitted"
					? "pending"
					: "missing_bank_transaction",
		}));
}
