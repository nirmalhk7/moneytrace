import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { assertSandboxKey } from "../providers/column";
const amount = z
	.union([z.string().regex(/^-?\d+$/), z.number().int().safe()])
	.transform(String);
const reportRow = z.object({
	bank_account_id: z.string().min(1),
	transaction_id: z.string().min(1),
	transaction_type: z.string().min(1),
	currency: z.literal("USD"),
	effective_at_utc: z.string().datetime(),
	available_amount: amount,
	pending_amount: amount,
	locked_amount: amount,
	holding_amount: amount,
});
const report = z.object({ rows: z.array(reportRow).min(1).max(2000) });
type Row = z.infer<typeof reportRow>;
type Ledger = {
	transfer_id: string;
	account_id: string;
	source_type: string | null;
	amount: string | null;
	pending_amount: string;
	holding_amount: string;
	journal_count: string;
	review: boolean;
};
function stage(type: string) {
	if (type === "ach.outgoing_transfer.settled") return "payout_settled";
	if (type === "ach.outgoing_transfer.returned") return "payout_returned";
	return null;
}
function bucket(
	reportAmount: string,
	ledgerAmount: string | undefined,
	reason: string | null,
) {
	return {
		status: reason
			? "unresolved"
			: BigInt(reportAmount) === BigInt(ledgerAmount ?? "0")
				? "matched"
				: "mismatch",
		reportAmount,
		ledgerAmount: reason ? null : ledgerAmount,
		reason,
	};
}
function compareRow(row: Row, ledger: Ledger | undefined, duplicate: boolean) {
	let reason: string | null = null;
	if (duplicate) reason = "Duplicate report identity requires review.";
	else if (!stage(row.transaction_type))
		reason = "This report type has no payout journal mapping.";
	else if (!ledger || ledger.account_id !== row.bank_account_id)
		reason = "No matching payout and bank account under this sandbox key.";
	else if (ledger.review)
		reason = "Unresolved return or event evidence requires review.";
	else if (ledger.journal_count !== "1" || ledger.amount === null)
		reason = "Matching ledger journal is missing or ambiguous.";
	return {
		transactionId: row.transaction_id,
		transactionType: row.transaction_type,
		available: bucket(
			row.available_amount,
			ledger?.amount ?? undefined,
			reason,
		),
		pending: bucket(row.pending_amount, ledger?.pending_amount, reason),
		locked: {
			status: "unresolved",
			reportAmount: row.locked_amount,
			reason: "No account-scoped ledger mapping.",
		},
		holding: bucket(row.holding_amount, ledger?.holding_amount, reason),
	};
}
export async function compareBucketEvidence(
	pool: Pool,
	raw: unknown,
	key: string,
) {
	assertSandboxKey(key);
	const data = report.parse(raw);
	const ids = [...new Set(data.rows.map((row) => row.transaction_id))];
	const fingerprint = createHash("sha256").update(key).digest("hex");
	const found = await pool.query<Ledger>(
		`SELECT pa.provider_transfer_id AS transfer_id,pa.provider_request->>'bankAccountId' AS account_id,j.source_type,
 (sum(le.debit_minor-le.credit_minor) FILTER (WHERE le.account='bank_cash'))::text AS amount,
 COALESCE(sum(le.debit_minor-le.credit_minor) FILTER (WHERE le.account='bank_pending'),0)::text AS pending_amount,
 COALESCE(sum(le.debit_minor-le.credit_minor) FILTER (WHERE le.account='bank_holding'),0)::text AS holding_amount,
 count(DISTINCT j.id)::text AS journal_count,
 (EXISTS (SELECT 1 FROM column_event_inbox ce WHERE ce.transfer_id=pa.provider_transfer_id AND (ce.disputed OR (ce.disposition='review' AND ce.event_type LIKE 'ach.outgoing_transfer.%'))) OR EXISTS (SELECT 1 FROM column_event_conflicts cc WHERE cc.transfer_id=pa.provider_transfer_id) OR EXISTS (SELECT 1 FROM column_evidence_lookup_reviews lr WHERE lr.transfer_id=pa.provider_transfer_id)) AS review
 FROM payout_attempts pa LEFT JOIN ledger_journals j ON j.source_id=pa.id::text AND j.source_type IN ('payout_settled','payout_returned') LEFT JOIN ledger_entries le ON le.journal_id=j.id
 WHERE pa.provider_transfer_id=ANY($1::text[]) AND pa.provider_mode='column' AND pa.provider_key_fingerprint=$2
 GROUP BY pa.id,j.source_type`,
		[ids, fingerprint],
	);
	const byKey = new Map(
		found.rows.map((row) => [`${row.transfer_id}\0${row.source_type}`, row]),
	);
	const counts = new Map<string, number>();
	for (const row of data.rows) {
		const id = `${row.transaction_id}\0${row.transaction_type}`;
		counts.set(id, (counts.get(id) ?? 0) + 1);
	}
	return {
		source: "supplied-report-and-local-ledger",
		disclaimer:
			"User-supplied report provenance and completeness are unverified. These are per-journal deltas, not account-wide balances. Locked is unmapped; this read-only comparison cannot authorize a payout or repair.",
		rows: data.rows.map((row) =>
			compareRow(
				row,
				byKey.get(`${row.transaction_id}\0${stage(row.transaction_type)}`),
				(counts.get(`${row.transaction_id}\0${row.transaction_type}`) ?? 0) > 1,
			),
		),
	};
}
