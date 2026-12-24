const buckets = ["available", "pending", "locked", "holding"] as const;
type Bucket = (typeof buckets)[number];
type Balances = Record<Bucket, string>;
export type BucketAudit = {
	rows: number;
	opening: Balances;
	closing: Balances;
	issues: string[];
};
function integer(value: unknown, label: string): bigint {
	if (
		(typeof value !== "string" || !/^-?\d+$/.test(value)) &&
		!(typeof value === "number" && Number.isSafeInteger(value))
	)
		throw new Error(`${label} must be an integer in minor units.`);
	return BigInt(value as string | number);
}
export function auditBucketReport(
	text: string,
	account: string,
	from: string,
	to: string,
	opening: Balances,
): BucketAudit {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new Error("Report must be valid JSON.");
	}
	if (!Array.isArray(parsed) || parsed.length === 0)
		throw new Error("Report must be a nonempty JSON array.");
	if (!account.trim()) throw new Error("Bank account ID is required.");
	const zoned = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
	if (
		!zoned.test(from) ||
		!zoned.test(to) ||
		!Number.isFinite(Date.parse(from)) ||
		!Number.isFinite(Date.parse(to)) ||
		Date.parse(from) >= Date.parse(to)
	)
		throw new Error("Use a valid UTC-offset window with an exclusive end.");
	const balances = Object.fromEntries(
		buckets.map((bucket) => [
			bucket,
			integer(opening[bucket], `Opening ${bucket}`),
		]),
	) as Record<Bucket, bigint>;
	const issues: string[] = [];
	const seen = new Set<string>();
	let previous = Number.NEGATIVE_INFINITY;
	for (const [index, value] of parsed.entries()) {
		const rowNumber = index + 1;
		if (!value || typeof value !== "object" || Array.isArray(value))
			throw new Error(`Row ${rowNumber} must be an object.`);
		const row = value as Record<string, unknown>;
		if (row.bank_account_id !== account || row.currency !== "USD")
			throw new Error(`Row ${rowNumber} must match the selected USD account.`);
		if (
			typeof row.transaction_id !== "string" ||
			!row.transaction_id ||
			typeof row.transaction_type !== "string" ||
			!row.transaction_type
		)
			throw new Error(`Row ${rowNumber} needs a transaction ID and type.`);
		if (
			typeof row.effective_at_utc !== "string" ||
			!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(row.effective_at_utc)
		)
			throw new Error(`Row ${rowNumber} needs effective_at_utc in UTC.`);
		const date = Date.parse(row.effective_at_utc);
		if (
			!Number.isFinite(date) ||
			date < Date.parse(from) ||
			date >= Date.parse(to)
		)
			throw new Error(`Row ${rowNumber} falls outside the requested window.`);
		if (date < previous)
			throw new Error(`Row ${rowNumber} is out of chronological order.`);
		if (date === previous)
			issues.push(`Row ${rowNumber}: equal timestamps need ordering review.`);
		previous = date;
		const identity = JSON.stringify([
			row.transaction_id,
			row.transaction_type,
			row.effective_at_utc,
			...buckets.flatMap((bucket) => [
				String(row[`${bucket}_amount`]),
				String(row[`${bucket}_balance`]),
			]),
		]);
		if (seen.has(identity))
			issues.push(`Row ${rowNumber}: duplicate row requires review.`);
		seen.add(identity);
		for (const bucket of buckets) {
			const amount = integer(
				row[`${bucket}_amount`],
				`Row ${rowNumber} ${bucket} amount`,
			);
			const reported = integer(
				row[`${bucket}_balance`],
				`Row ${rowNumber} ${bucket} balance`,
			);
			const expected = balances[bucket] + amount;
			if (expected !== reported)
				issues.push(
					`Row ${rowNumber}: ${bucket} balance expected ${expected}, reported ${reported}.`,
				);
			balances[bucket] = reported;
		}
	}
	return {
		rows: parsed.length,
		opening,
		closing: Object.fromEntries(
			buckets.map((bucket) => [bucket, balances[bucket].toString()]),
		) as Balances,
		issues,
	};
}
