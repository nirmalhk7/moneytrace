import type { EvidenceRow, closeFixture } from "./close-fixture";
import type { Registry } from "./receipt-fixture";

type Packet = ReturnType<typeof closeFixture>;
const incoming = "ach.incoming_transfer.";
const settled = `${incoming}settled`;
const returned = `${incoming}returned`;
type Line = { row: EvidenceRow; line: string };
type Finding = {
	status: "Attributed" | "Suspense" | "Returned" | "Excluded";
	reason: string;
	customer?: string;
	amount?: string;
};
const hold = (reason: string): Finding => ({ status: "Suspense", reason });

function valid(value: unknown): value is string {
	return (
		typeof value === "string" && value.length > 0 && value.trim() === value
	);
}
function registryFor(packet: Packet) {
	const directory = packet.registry;
	if (directory === undefined) return;
	if (!Array.isArray(directory.numbers) || !Array.isArray(directory.references))
		throw Error("Missing receipt directory or references.");
	for (const n of directory.numbers) {
		if (![n.id, n.bank, n.customer].every(valid))
			throw Error("Invalid receiving number mapping.");
	}
	for (const r of directory.references) {
		if (
			![r.transfer, r.customer, r.number, r.cents].every(valid) ||
			!(
				/^[1-9]\d{0,18}$/.test(r.cents) &&
				BigInt(r.cents) <= 9223372036854775807n
			)
		)
			throw Error("Invalid expected receipt.");
	}
	if (
		directory.coverage === "complete" &&
		directory.platform_id === packet.platform_id &&
		directory.day === packet.today.from_date &&
		directory.zone === packet.today.time_zone
	)
		return directory;
}

function ownership(row: EvidenceRow, directory: Registry | undefined): Finding {
	if (!directory)
		return hold("Missing, incomplete or out-of-day mapping evidence.");
	const numbers = directory.numbers.filter(
		(n) => n.id === row.account_number_id,
	);
	const refs = directory.references.filter(
		(r) => r.transfer === row.transaction_id,
	);
	const [number] = numbers;
	const [ref] = refs;
	if (!number || numbers.length !== 1)
		return hold(
			number ? "Ambiguous receiving number." : "Unknown receiving number.",
		);
	if (!ref || refs.length !== 1)
		return hold("Missing or ambiguous expected receipt.");
	if (
		number.bank !== row.bank_account_id ||
		number.customer !== ref.customer ||
		number.id !== ref.number ||
		BigInt(ref.cents) !== BigInt(row.available_amount ?? "0")
	)
		return hold("Account, customer, reference or amount conflict.");
	return {
		status: "Attributed",
		customer: number.customer,
		amount: ref.cents,
		reason: "One directory entry and one expected receipt agree.",
	};
}

function classify(
	lines: Line[],
	directory: Registry | undefined,
	consistent: Set<string>,
): Finding {
	const credits = lines.filter((l) => l.row.transaction_type === settled);
	const first = credits[0]?.row;
	if (!first || credits.length !== 1)
		return hold("Missing or repeated settlement.");
	if (!consistent.has(first.bank_account_id ?? ""))
		return hold("Review account close exceptions first.");
	if (BigInt(first.available_amount ?? "0") <= 0n)
		return lines.length === 1 &&
			!directory?.references.some((r) => r.transfer === first.transaction_id)
			? {
					status: "Excluded",
					reason: "Nonpositive settlement is not a receipt.",
				}
			: hold("No positive settlement.");
	if (!valid(first.account_number_id)) return hold("Missing receiving number.");
	return lines.length === 1
		? ownership(first, directory)
		: inspectReturn(first, lines);
}
function inspectReturn(first: EvidenceRow, lines: Line[]): Finding {
	const reversal = lines.find((l) => l.row.transaction_type === returned)?.row;
	if (lines.length !== 2 || !reversal)
		return hold("Conflicting stages or disputed return.");
	if (
		reversal.bank_account_id !== first.bank_account_id ||
		reversal.account_number_id !== first.account_number_id ||
		BigInt(reversal.available_amount ?? "0") !==
			-BigInt(first.available_amount ?? "0") ||
		!(
			Date.parse(reversal.effective_at_utc ?? "") >
			Date.parse(first.effective_at_utc ?? "")
		)
	)
		return hold("Return scope, date or amount conflict.");
	return {
		status: "Returned",
		reason:
			"Later offsetting return in this file. Excluded from attributed totals.",
	};
}

function indexRows(rows: EvidenceRow[]) {
	const grouped = new Map<string, Line[]>();
	rows.forEach((row, i) => {
		const key = row.transaction_id ?? "";
		const lines = grouped.get(key) ?? [];
		lines.push({ row, line: String(i + 1) });
		grouped.set(key, lines);
	});
	return [...grouped.entries()].filter(([, lines]) =>
		lines.some((x) => x.row.transaction_type?.startsWith(incoming)),
	);
}

export function receiptQueue(
	input: Packet,
	accounts: { account: string; status: string }[],
) {
	const directory = registryFor(input);
	const consistent = new Set(
		accounts.filter((a) => a.status === "consistent").map((a) => a.account),
	);
	const totals = new Map<string, bigint>();
	const groups = indexRows(input.movements.rows);
	const present = new Set(groups.map(([key]) => key));
	for (const ref of input.registry?.references ?? []) {
		if (!present.has(ref.transfer)) {
			groups.push([ref.transfer, []]);
			present.add(ref.transfer);
		}
	}
	const items = groups.map(([transfer, lines]) => {
		const finding = classify(lines, directory, consistent);
		if (finding.customer && finding.amount)
			totals.set(
				finding.customer,
				(totals.get(finding.customer) ?? 0n) + BigInt(finding.amount),
			);
		return { transfer, rows: lines.map((l) => l.line), ...finding };
	});
	return {
		items,
		totals: [...totals].map(([customer, value]) => ({
			customer,
			cents: String(value),
		})),
	};
}

export type Decision = { transfer: string; decision: string; note: string };
export function validateDecisions(
	value: unknown,
	queue: ReturnType<typeof receiptQueue>,
): Decision[] {
	if (!Array.isArray(value)) throw Error("Invalid receipt history.");
	const keys = new Set(queue.items.map((x) => x.transfer));
	const seen = new Set<string>();
	return value.map(({ transfer, decision, note }) => {
		const key = JSON.stringify([transfer, decision, note]);
		if (!valid(transfer) || !keys.has(transfer))
			throw Error("Unknown receipt decision reference.");
		if (
			!["wait", "escalate"].includes(decision) ||
			!valid(note) ||
			note.length > 500 ||
			seen.has(key)
		)
			throw Error("Invalid or repeated receipt decision.");
		seen.add(key);
		return { transfer, decision, note };
	});
}
