import type { EvidenceRow, closeFixture } from "./close-fixture";
import { parentConflicts } from "./directory-revision";
import {
	type Line,
	classify,
	hold,
	incoming,
	registryFor,
	valid,
} from "./receipt-matching";
type ScopedDirectory = ReturnType<typeof registryFor>;
type Packet = ReturnType<typeof closeFixture>;
function indexRows(rows: EvidenceRow[]) {
	const grouped = new Map<string, Line[]>();
	rows.forEach((row, i) => {
		const key = row.transaction_id ?? "";
		const lines = grouped.get(key) ?? [];
		lines.push({ row, line: String(i + 1) });
		grouped.set(key, lines);
	});
	return grouped;
}

type Account = { account: string; status: string };
export type Prior = {
	inputs: Packet;
	accounts: (Account & { issues: string[] })[];
	history?: Decision[];
	queue?: ReturnType<typeof receiptQueue>;
	payoutAuthorized: boolean;
	version: string;
};

function transfers(directory: ScopedDirectory, rows: Map<string, Line[]>) {
	const ids = new Set(directory?.references.map((r) => r.transfer));
	for (const [key, lines] of rows) {
		if (lines.some((x) => x.row.transaction_type?.startsWith(incoming)))
			ids.add(key);
	}
	return ids;
}

function combined(
	input: Packet,
	directory: ScopedDirectory,
	earlier: ScopedDirectory,
	past?: Packet,
) {
	const current = indexRows(input.movements.rows);
	const prior = indexRows(past?.movements.rows ?? []);
	const ids = new Set([
		...transfers(earlier, prior),
		...transfers(directory, current),
	]);
	const ordered = new Set([...prior.keys(), ...current.keys(), ...ids]);
	return [...ordered]
		.filter((key) => ids.has(key))
		.map((transfer) => ({
			transfer,
			before: prior.get(transfer) ?? [],
			after: current.get(transfer) ?? [],
		}));
}

export function receiptQueue(
	input: Packet,
	accounts: Account[],
	past?: { inputs: Packet; accounts: Account[] },
) {
	const directory = registryFor(input);
	const earlier = past && registryFor(past.inputs);
	const consistent = new Set(
		accounts.filter((a) => a.status === "consistent").map((a) => a.account),
	);
	for (const a of past?.accounts ?? [])
		if (a.status !== "consistent") consistent.delete(a.account);
	const conflictFor = checkConflicts(directory, earlier);
	const totals = new Map<string, bigint>();
	const items = combined(input, directory, earlier, past?.inputs).map(
		({ transfer, before, after }) => {
			const conflict = conflictFor({ transfer, before, after });
			const finding = conflict
				? hold(conflict)
				: classify(
						[...before, ...after],
						before.length ? earlier : directory,
						consistent,
					);
			if (finding.customer && finding.amount)
				totals.set(
					finding.customer,
					(totals.get(finding.customer) ?? 0n) + BigInt(finding.amount),
				);
			return {
				transfer,
				rows: after.map((l) => l.line),
				...(past ? { priorRows: before.map((l) => l.line) } : {}),
				...finding,
			};
		},
	);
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

function checkConflicts(directory: ScopedDirectory, earlier: ScopedDirectory) {
	const conflicts = parentConflicts(earlier, directory);

	const oldRefs = new Set(earlier?.references.map((r) => r.transfer));
	const newRefs = new Set(directory?.references.map((r) => r.transfer));
	return ({ transfer, before, after }: ReturnType<typeof combined>[number]) => {
		const reused = oldRefs.has(transfer) && newRefs.has(transfer);
		const shifted = !before.length && oldRefs.has(transfer) && after.length;
		const conflict = [...before, ...after]
			.map((l) => conflicts.get(l.row.account_number_id ?? ""))
			.find(Boolean);
		return (
			conflict ||
			(reused || shifted
				? "Expected receipt conflicts across reporting days."
				: undefined)
		);
	};
}
