import type { Inputs } from "./close-scope";
import type { Registry } from "./receipt-fixture";
import { registryFor, valid } from "./receipt-matching";

type NumberEntry = Registry["numbers"][number];
type Correction = Omit<Registry, "references"> & {
	source: string;
	reason: string;
};

export function parentConflicts(...directories: (Registry | undefined)[]) {
	const banks = new Map<string, Set<string>>();
	for (const day of directories)
		for (const entry of day?.numbers ?? []) {
			const set = banks.get(entry.id) ?? new Set<string>();
			set.add(entry.bank);
			banks.set(entry.id, set);
		}
	const conflicts = new Map<string, string>();
	for (const [id, parents] of banks)
		if (parents.size > 1)
			conflicts.set(
				id,
				`Conflicting parent accounts for ${id} · ${[...parents].join(" / ")}`,
			);
	return conflicts;
}

function fields(obj: object, names: string[]) {
	if (
		Object.keys(obj).length !== names.length ||
		!names.every((k) => Object.hasOwn(obj, k))
	)
		throw Error("Supply only the requested correction fields.");
}

function validateMapping(
	entry: NumberEntry,
	first: Inputs,
	directory: Registry,
	seen: Set<string>,
) {
	fields(entry, ["bank", "id", "customer"]);
	if (
		![entry.id, entry.bank, entry.customer].every(valid) ||
		seen.has(entry.id)
	)
		throw Error("Each corrected number requires a single mapping.");
	seen.add(entry.id);
	const rows = first.movements.rows.filter(
		(r) =>
			r.account_number_id === entry.id &&
			r.transaction_type === "ach.incoming_transfer.settled" &&
			BigInt(r.available_amount ?? "0") > 0n,
	);
	if (!rows.length || rows.some((r) => r.bank_account_id !== entry.bank))
		throw Error("No matching original receiving account.");
	const existing = directory.numbers.filter((n) => n.id === entry.id);
	if (existing.length === 1 && existing[0]?.customer === entry.customer)
		throw Error("The mapping is unchanged.");
	const refs = directory.references.filter((r) =>
		rows.some((row) => row.transaction_id === r.transfer),
	);
	if (
		!refs.some((r) => r.customer === entry.customer) ||
		refs.some((r) => r.number === entry.id && r.customer !== entry.customer)
	)
		throw Error("Customer conflicts with original receipt evidence.");
}

export function reviseDirectory(
	first: Inputs,
	next: Inputs,
	change: Correction,
) {
	const directory = registryFor(first);
	fields(change, [
		"day",
		"zone",
		"coverage",
		"platform_id",
		"numbers",
		"reason",
		"source",
	]);
	const scope = ["day", "zone", "coverage", "platform_id"] as const;
	if (!directory || scope.some((k) => change[k] !== directory[k]))
		throw Error("Match the complete original directory scope.");
	if (
		!valid(change.source) ||
		!valid(change.reason) ||
		!Array.isArray(change.numbers) ||
		!change.numbers.length
	)
		throw Error("Supply a source reference, reason and corrected numbers.");
	const seen = new Set<string>();
	for (const entry of change.numbers)
		validateMapping(entry, first, directory, seen);
	const numbers = [
		...directory.numbers.filter((n) => !seen.has(n.id)),
		...change.numbers,
	];
	const revised = { ...first, registry: { ...directory, numbers } };
	const conflicts = parentConflicts(
		directory,
		revised.registry,
		registryFor(next),
	);
	for (const id of seen) if (conflicts.has(id)) throw Error(conflicts.get(id));
	return revised;
}
