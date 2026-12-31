import { type BucketAudit, auditBucketReport } from "./bucket-report";

const buckets = ["available", "pending", "locked", "holding"] as const;
type Input = {
	report: string;
	summary: string;
	account: string;
	date: string;
	timeZone: string;
	opening: BucketAudit["opening"];
};
type Check = { label: string; expected: string; observed: string };
export type DailyCompleteness = {
	status: "consistent" | "mismatch" | "unverified";
	issues: string[];
	checks: Check[];
};

function readSummary({ summary, account, date, timeZone }: Input) {
	const parsed = JSON.parse(summary);
	const value =
		Array.isArray(parsed) && parsed.length === 1 ? parsed[0] : parsed;
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new Error("Choose one daily summary for the selected account.");
	const scope = {
		bank_account_id: account,
		date,
		time_zone: timeZone,
		currency: "USD",
	};
	for (const [key, expected] of Object.entries(scope)) {
		if (!expected.trim() || value[key] !== expected)
			throw new Error(`Daily summary must match ${key}.`);
	}
	return value as Record<string, unknown>;
}

function check(label: string, expected: unknown, observed: bigint): Check {
	if (
		!(typeof expected === "number" && Number.isSafeInteger(expected)) &&
		!(typeof expected === "string" && /^-?\d+$/.test(expected))
	)
		throw new Error(`Daily summary needs an exact integer for ${label}.`);
	return {
		label,
		expected: BigInt(expected).toString(),
		observed: observed.toString(),
	};
}

type Row = Record<string, string | number> & {
	transaction_id: string;
	transaction_type: string;
	effective_at_utc: string;
};

function validateDay(rows: Row[], date: string, timeZone: string) {
	// Compare local calendar dates, including both occurrences of a repeated hour.
	const formatter = new Intl.DateTimeFormat("sv-SE", { timeZone });
	for (const [index, row] of rows.entries()) {
		const instant = new Date(row.effective_at_utc);
		if (
			instant.toISOString().slice(0, 19) !==
				row.effective_at_utc.slice(0, 19) ||
			formatter.format(instant) !== date
		)
			throw new Error(
				`Row ${index + 1} falls outside the selected reporting day.`,
			);
		if (
			row.transaction_id.startsWith("tbat_") ||
			/batch|rolled[._ -]?up/i.test(row.transaction_type)
		)
			throw new Error(
				`Row ${index + 1}: Rolled-up transactions require individual report rows.`,
			);
	}
}

function bucketChecks(
	bucket: (typeof buckets)[number],
	rows: Row[],
	audit: BucketAudit,
	summary: Record<string, unknown>,
) {
	let credit = 0n;
	let debit = 0n;
	for (const row of rows) {
		const delta = BigInt(row[`${bucket}_amount`] as string | number);
		if (delta > 0n) credit += delta;
		else debit += delta;
	}
	const totals = {
		open: BigInt(audit.opening[bucket]),
		credit,
		debit,
		close: BigInt(audit.closing[bucket]),
	};
	const label = bucket.charAt(0).toUpperCase() + bucket.slice(1);
	return Object.entries(totals).map(([metric, total]) =>
		check(`${label} ${metric}`, summary[`${bucket}_balance_${metric}`], total),
	);
}

// Agreement only compares aggregates. It cannot identify or authorize a payout.
export function auditDailyCompleteness(
	input: Input,
	completeAccountGroup = false,
): DailyCompleteness {
	try {
		if (!input.summary.trim() || !input.report.trim())
			throw new Error(
				"Both a daily summary and transaction report are required.",
			);
		const summary = readSummary(input);
		// The bucket audit validates amounts, ordering and running balances. The
		// exact reporting day is checked in the selected zone after UTC parsing.
		const audit =
			completeAccountGroup && input.report === "[]"
				? {
						rows: 0,
						opening: input.opening,
						closing: input.opening,
						issues: [],
					}
				: auditBucketReport(
						input.report,
						input.account,
						"0001-01-01T00:00:00Z",
						"9999-12-31T23:59:59Z",
						input.opening,
					);
		if (audit.issues.length)
			return { status: "unverified", issues: audit.issues, checks: [] };
		const rows: Row[] = JSON.parse(input.report);
		validateDay(rows, input.date, input.timeZone);
		const checks = [
			check("Transaction count", summary.transaction_count, BigInt(audit.rows)),
			...buckets.flatMap((bucket) =>
				bucketChecks(bucket, rows, audit, summary),
			),
		];
		const issues = checks
			.filter((item) => item.observed !== item.expected)
			.map(
				(item) =>
					`${item.label}: summary ${item.expected}, report ${item.observed}.`,
			);
		return {
			status: issues.length ? "mismatch" : "consistent",
			issues,
			checks,
		};
	} catch (cause) {
		return {
			status: "unverified",
			checks: [],
			issues: [
				cause instanceof Error
					? cause.message
					: "Unable to compare daily evidence.",
			],
		};
	}
}
