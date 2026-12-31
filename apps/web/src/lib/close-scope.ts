import type { EvidenceRow, closeFixture } from "./close-fixture";
export type Inputs = ReturnType<typeof closeFixture>;
type Report = Inputs["today"];
export type Citation = { line: string; row: EvidenceRow };

export function required(value: string | undefined, label: string): string {
	if (typeof value !== "string" || !value.trim() || value.trim() !== value)
		throw new Error(`Missing or invalid ${label}`);
	return value;
}

export function cents(row: EvidenceRow, field: string) {
	const value = required(row[field], field);
	if (!/^-?\d{1,19}$/.test(value))
		throw new Error(`Expected quoted integer cents for ${field}`);
	const amount = BigInt(value);
	if (BigInt.asIntN(64, amount) !== amount)
		throw Error(`${field} is outside signed int64.`);
	return amount.toString();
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

export function roster(input: Inputs) {
	const platform = required(input.platform_id, "platform scope");
	if (!Array.isArray(input.expectedAccounts) || !input.expectedAccounts.length)
		throw Error("Missing account roster.");
	const ids = new Set(
		input.expectedAccounts.map((id) => required(id, "roster account")),
	);
	if (ids.size !== input.expectedAccounts.length)
		throw Error("Duplicate roster entries.");
	for (const file of [input.previous, input.today, input.movements]) {
		if (
			file.platform_id !== platform ||
			file.coverage !== "all_accounts" ||
			"bank_account_id" in file
		)
			throw Error(`${file.id} must cover the same whole-platform scope.`);
		for (const [index, row] of file.rows.entries()) {
			if (
				!ids.has(row.bank_account_id ?? "") ||
				(row.platform_id !== undefined && row.platform_id !== platform)
			)
				throw Error(`${file.id} row ${index + 1} outside expected scope.`);
		}
	}
	return ids;
}

export function checkScope({ previous, today, movements }: Inputs) {
	if (!previous || !today || !movements)
		throw Error("Missing prior, current or transaction report.");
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

export function group(file: Report) {
	const map = new Map<string, Citation[]>();
	for (const [index, row] of file.rows.entries()) {
		if (
			!row ||
			typeof row !== "object" ||
			Object.values(row).some((value) => typeof value !== "string")
		)
			throw new Error(
				`${file.id} row ${index + 1}: Use flat rows with string fields.`,
			);
		if (
			(row.date !== undefined && row.date !== file.from_date) ||
			(row.time_zone !== undefined && row.time_zone !== file.time_zone)
		)
			throw new Error(
				`${file.id} row ${index + 1} scope conflicts with report metadata.`,
			);
		const account = required(
			row.bank_account_id,
			`${file.id} row ${index + 1} account ID`,
		);
		if (row.currency !== "USD")
			throw new Error(
				`${file.id} row ${index + 1}: Only USD reports are supported.`,
			);
		const lines = map.get(account) ?? [];
		lines.push({ line: String(index + 1), row });
		map.set(account, lines);
	}
	return map;
}
