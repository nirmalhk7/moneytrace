import type { EvidenceRow, closeFixture } from "./close-fixture";
import type { Registry } from "./receipt-fixture";

type Packet = ReturnType<typeof closeFixture>;
export const incoming = "ach.incoming_transfer.";
const settled = `${incoming}settled`;
const returned = `${incoming}returned`;
export type Line = { row: EvidenceRow; line: string };
type Finding = {
	status: "Attributed" | "Suspense" | "Returned" | "Excluded";
	reason: string;
	customer?: string;
	amount?: string;
};
export const hold = (reason: string): Finding => ({
	status: "Suspense",
	reason,
});

export function valid(value: unknown): value is string {
	return (
		typeof value === "string" && value.length > 0 && value.trim() === value
	);
}
function validReference(reference: Registry["references"][number]) {
	return (
		reference &&
		[
			reference.transfer,
			reference.customer,
			reference.number,
			reference.cents,
		].every(valid) &&
		/^[1-9]\d{0,18}$/.test(reference.cents) &&
		BigInt(reference.cents) <= 9223372036854775807n
	);
}

export function registryFor(packet: Packet) {
	const directory = packet.registry;
	if (!directory) return;
	if (
		directory.coverage !== "complete" ||
		directory.platform_id !== packet.platform_id ||
		directory.day !== packet.today.from_date ||
		directory.zone !== packet.today.time_zone
	)
		return;
	if (
		!Array.isArray(directory.numbers) ||
		!Array.isArray(directory.references) ||
		!directory.numbers.every(
			(n) => n && [n.id, n.bank, n.customer].every(valid),
		) ||
		!directory.references.every(validReference)
	)
		return;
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

export function classify(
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
	return examineCredit(first, lines, directory);
}
function examineCredit(
	first: EvidenceRow,
	lines: Line[],
	directory: Registry | undefined,
): Finding {
	const matched = ownership(first, directory);
	if (lines.length === 1) return matched;
	const pair = inspectReturn(first, lines);
	return pair.status === "Returned" && matched.status !== "Attributed"
		? hold(`Offsetting return found. Attribution unresolved. ${matched.reason}`)
		: pair;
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
			"Later offsetting return in the reviewed period. Excluded from attributed totals.",
	};
}
