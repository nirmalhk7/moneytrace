import { type EvidenceRow, buckets } from "./close-fixture";
import { auditDailyCompleteness } from "./daily-completeness";
import {
	type Decision,
	receiptQueue,
	validateDecisions,
} from "./receipt-review";

import {
	type Citation,
	type Inputs,
	cents,
	checkScope,
	group,
	required,
	roster,
} from "./close-scope";
const version = "moneytrace.synthetic-close.v2";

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

function validateSummary(row: EvidenceRow) {
	const count = cents(row, "transaction_count");
	if (BigInt(count) < 0n) throw Error("Negative transaction count.");
	for (const metric of ["open", "close", "credit", "debit"])
		balances(row, metric);
}

function checkRows(lines: Citation[], report: string) {
	const seen = new Set<string>();
	for (const { row, line } of lines) {
		try {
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
		} catch (error) {
			throw Error(
				`${report} row ${line}: ${error instanceof Error ? error.message : "Invalid transaction"}`,
			);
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
	const priorSummary = single(prior, "previous");
	validateSummary(priorSummary);
	const previous = balances(priorSummary, "close");
	const summary = single(current, "current");
	validateSummary(summary);
	const opening = balances(summary, "open");
	const rows = transactions.map((x) => x.row);
	checkRows(transactions, input.movements.id);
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
				`${input.previous.id} row ${prior[0]?.line} → ${input.today.id} row ${current[0]?.line}: ${x.label} differs by ${BigInt(x.observed) - BigInt(x.expected)} cents. Inspect the prior close and current opening.`,
		);
	issues.push(
		...daily.issues.map((issue) =>
			!/^Row /.test(issue)
				? `${input.today.id} row ${current[0]?.line} · ${input.movements.id}: ${issue}`
				: issue.replace(
						/^Row (\d+)/,
						(_, n) =>
							`${input.movements.id} row ${transactions[Number(n) - 1]?.line}`,
					),
		),
	);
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
	const ids = roster(input);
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
				issues: [
					`${input.previous.id} row ${sources.previousRows.join(",") || "missing"} / ${input.today.id} row ${sources.summaryRows.join(",") || "missing"} · ${error instanceof Error ? error.message : "Invalid evidence"}`,
				],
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
		throw new Error("Expected a Moneytrace synthetic close v2 packet.");
	const inputs: Inputs = packet.inputs;
	const accounts = evaluate(inputs);
	const queue = receiptQueue(inputs, accounts);
	const history = validateDecisions(
		packet.history === undefined ? [] : packet.history,
		queue,
	);
	const result = {
		version,
		inputs,
		accounts,
		payoutAuthorized: false,
		...(queue.items.length
			? {
					queue,
					history,
					...(history.length ? { reviewedInputs: JSON.stringify(inputs) } : {}),
				}
			: {}),
	};
	if (JSON.stringify(result, null, 2).length > 1000000)
		throw new Error("Reduce the sample size for a replayable download.");
	const replay = Object.keys(packet).some(
		(k) => k !== "version" && k !== "inputs",
	);
	if (replay && JSON.stringify(packet) !== JSON.stringify(result))
		throw new Error(
			"Saved review differs from recomputed evidence. Request the original packet.",
		);
	return result;
}

export function recordDecision(
	review: ReturnType<typeof reviewClose>,
	entry: Decision,
) {
	const history = review.history ?? [];
	if (
		history.some(
			(d) =>
				d.transfer === entry.transfer &&
				d.decision === entry.decision &&
				d.note === entry.note,
		)
	)
		return review;
	return reviewClose(
		JSON.stringify({
			...review,
			history: [...history, entry],
			reviewedInputs: JSON.stringify(review.inputs),
		}),
	);
}
