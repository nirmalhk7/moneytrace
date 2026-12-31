import { type EvidenceRow, buckets, type closeFixture } from "./close-fixture";
import { auditDailyCompleteness } from "./daily-completeness";

type Inputs = ReturnType<typeof closeFixture>;
type Report = Inputs["today"];
type Citation = { line: string; row: EvidenceRow };
const version = "moneytrace.synthetic-close.v1";

function required(value: string | undefined, label: string): string {
	if (typeof value !== "string" || !value.trim() || value.trim() !== value)
		throw new Error(`Missing or invalid ${label}`);
	return value;
}

function cents(row: EvidenceRow, field: string) {
	const value = required(row[field], field);
	if (!/^-?\d{1,19}$/.test(value))
		throw new Error(`Expected quoted integer cents for ${field}`);
	return BigInt(value).toString();
}

function checkReport(report: Report, type: string, date: string, zone: string) {
	const id = required(report.id, "report ID");
	if (
		report.type !== type ||
		report.from_date !== date ||
		report.to_date !== date ||
		report.time_zone !== zone
	)
		throw new Error(`${id} has the wrong type, day or time zone.`);
	if (report.status !== "completed")
		throw new Error(`${id} is not completed. Wait for a completed file.`);
	if (
		!Array.isArray(report.rows) ||
		String(report.rows.length) !== report.row_count
	)
		throw new Error(`${id} row count differs. Obtain the entire file.`);
}

function checkScope({ previous, today, movements }: Inputs) {
	const day = required(today.from_date, "date");
	const instant = new Date(`${day}T00:00:00Z`);
	if (!Number.isFinite(+instant) || instant.toISOString().slice(0, 10) !== day)
		throw new Error("Invalid reporting date.");
	const zone = required(today.time_zone, "time zone");
	new Intl.DateTimeFormat("en-US", { timeZone: zone }).format(instant);
	const prior = new Date(+instant - 86400000).toISOString().slice(0, 10);
	checkReport(previous, "bank_account_summary", prior, zone);
	checkReport(today, "bank_account_summary", day, zone);
	checkReport(movements, "bank_account_transaction", day, zone);
	if (new Set([previous.id, today.id, movements.id]).size !== 3)
		throw new Error("Three distinct report IDs are required.");
	if (!today.rows.length) throw new Error("No daily account summaries.");
}

function group(file: Report) {
	const map = new Map<string, Citation[]>();
	for (const [index, row] of file.rows.entries()) {
		if (
			!row ||
			typeof row !== "object" ||
			Object.values(row).some((value) => typeof value !== "string")
		)
			throw new Error("Use flat rows with string fields.");
		if (
			(row.date !== undefined && row.date !== file.from_date) ||
			(row.time_zone !== undefined && row.time_zone !== file.time_zone)
		)
			throw new Error("Row scope conflicts with report metadata.");
		const account = required(row.bank_account_id, "account ID");
		if (row.currency !== "USD")
			throw new Error("Only USD reports are supported.");
		const lines = map.get(account) ?? [];
		lines.push({ line: String(index + 1), row });
		map.set(account, lines);
	}
	return map;
}

function single(lines: Citation[], label: string) {
	if (lines.length !== 1 || !lines[0])
		throw new Error(
			`Expected one ${label} summary. Check missing or duplicate account rows.`,
		);
	return lines[0].row;
}

function balances(row: EvidenceRow, metric: string) {
	const value = (name: string) => cents(row, `${name}_balance_${metric}`);
	return {
		available: value("available"),
		pending: value("pending"),
		locked: value("locked"),
		holding: value("holding"),
	};
}

function checkRows(rows: EvidenceRow[]) {
	const seen = new Set<string>();
	for (const row of rows) {
		const key = JSON.stringify([
			required(row.transaction_id, "transaction ID"),
			required(row.transaction_type, "transaction type"),
		]);
		if (seen.has(key))
			throw new Error("Repeated transaction and stage. Inspect source rows.");
		seen.add(key);
		for (const b of buckets) {
			cents(row, `${b}_amount`);
			cents(row, `${b}_balance`);
		}
	}
}

function inspect(
	input: Inputs,
	account: string,
	prior: Citation[],
	current: Citation[],
	transactions: Citation[],
) {
	const previous = balances(single(prior, "previous"), "close");
	const summary = single(current, "current");
	const opening = balances(summary, "open");
	const rows = transactions.map((x) => x.row);
	checkRows(rows);
	const continuity = buckets.map((bucket) => ({
		label: `${bucket} carry`,
		expected: previous[bucket],
		observed: opening[bucket],
	}));
	const date = input.today.from_date;
	const timeZone = input.today.time_zone;
	// Infer the first opening from the running balance. For no activity
	// the independent check is prior close plus zero net movement.
	const inferred = { ...previous };
	const first = rows[0];
	if (first)
		for (const b of buckets)
			inferred[b] = String(
				BigInt(cents(first, `${b}_balance`)) -
					BigInt(cents(first, `${b}_amount`)),
			);
	const daily = auditDailyCompleteness(
		{
			account,
			date,
			timeZone,
			opening: inferred,
			report: JSON.stringify(rows),
			summary: JSON.stringify({ ...summary, date, time_zone: timeZone }),
		},
		true,
	);
	const issues = continuity
		.filter((x) => x.expected !== x.observed)
		.map(
			(x) =>
				`${x.label} differs by ${BigInt(x.observed) - BigInt(x.expected)} cents. Inspect the prior close and current opening.`,
		);
	issues.push(...daily.issues);
	const status =
		daily.status === "unverified"
			? "unverified"
			: issues.length
				? "mismatch"
				: "consistent";
	return { status, issues, checks: [...continuity, ...daily.checks] };
}

function evaluate(input: Inputs) {
	checkScope(input);
	const prev = group(input.previous);
	const today = group(input.today);
	const tx = group(input.movements);
	const ids = new Set([...prev.keys(), ...today.keys(), ...tx.keys()]);
	return [...ids].sort().map((account) => {
		const prior = prev.get(account) ?? [];
		const current = today.get(account) ?? [];
		const transactions = tx.get(account) ?? [];
		const sources = {
			account,
			previousRows: prior.map((x) => x.line),
			summaryRows: current.map((x) => x.line),
			transactionRows: transactions.map((x) => x.line),
		};
		try {
			return {
				...sources,
				...inspect(input, account, prior, current, transactions),
			};
		} catch (error) {
			return {
				...sources,
				status: "unverified",
				issues: [error instanceof Error ? error.message : "Invalid evidence"],
				checks: [],
			};
		}
	});
}

export function closeText(inputs: Inputs) {
	return JSON.stringify({ version, inputs }, null, 2);
}

export function reviewClose(text: string) {
	if (text.length > 1000000)
		throw new Error("Use a synthetic packet under 1,000,000 characters.");
	const packet = JSON.parse(text, (_key, value) => {
		if (typeof value === "number")
			throw new Error("Quote every amount and count to preserve exact cents.");
		return value;
	});
	if (packet?.version !== version || !packet.inputs)
		throw new Error("Expected a Moneytrace synthetic close v1 packet.");
	const inputs: Inputs = packet.inputs;
	const accounts = evaluate(inputs);
	const result = { version, inputs, accounts, payoutAuthorized: false };
	if (JSON.stringify(result, null, 2).length > 1000000)
		throw new Error("Reduce the sample size for a replayable download.");
	const replay = "accounts" in packet || "payoutAuthorized" in packet;
	if (replay && JSON.stringify(packet) !== JSON.stringify(result))
		throw new Error(
			"Saved review differs from recomputed evidence. Request the original packet.",
		);
	return result;
}
