import { evaluate } from "./close-accounts";
import type { Inputs } from "./close-scope";
import {
	type Decision,
	type Prior,
	receiptQueue,
	validateDecisions,
} from "./receipt-review";

const version = "moneytrace.synthetic-close.v2";

export function closeText(inputs: Inputs) {
	return JSON.stringify({ version, inputs }, null, 2);
}

function parse(text: string) {
	if (text.length > 1000000)
		throw new Error("Use a synthetic packet under 1,000,000 characters.");
	const packet = JSON.parse(text, (_key, value) => {
		if (typeof value === "number")
			throw new Error("Quote every amount and count to preserve exact cents.");
		return value;
	});
	if (packet?.version !== version || !packet.inputs)
		throw new Error("Expected a Moneytrace synthetic close v2 packet.");
	return packet;
}

function calculate(packet: ReturnType<typeof parse>, prior?: Prior) {
	const inputs: Inputs = packet.inputs;
	const accounts = evaluate(inputs);
	const queue = receiptQueue(inputs, accounts, prior);
	const history = validateDecisions(
		packet.history === undefined ? [] : packet.history,
		queue,
	);
	const result = {
		version,
		inputs,
		accounts,
		payoutAuthorized: false,
		...(prior ? { prior } : {}),
		...(queue.items.length
			? {
					queue,
					history,
					...(history.length
						? {
								reviewedInputs: JSON.stringify(
									prior ? { inputs, prior } : inputs,
								),
							}
						: {}),
				}
			: {}),
	};
	if (JSON.stringify(result, null, 2).length > 1000000)
		throw new Error("Reduce the sample size for a replayable download.");
	const replay = Object.keys(packet).some(
		(k) => k !== "version" && k !== "inputs" && k !== "prior",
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
			reviewedInputs: JSON.stringify(
				review.prior
					? { inputs: review.inputs, prior: review.prior }
					: review.inputs,
			),
		}),
	);
}

export function reviewClose(text: string) {
	const packet = parse(text);
	if (packet.prior === undefined) return calculate(packet);
	if (!packet.prior?.accounts || packet.prior.prior !== undefined)
		throw Error("Attach one saved prior review.");
	const prior = calculate(parse(JSON.stringify(packet.prior)));
	const next = calculate(packet, prior);
	verifyLink(prior.inputs, next.inputs);
	return next;
}

function verifyLink(first: Inputs, second: Inputs) {
	if (JSON.stringify(first.today) !== JSON.stringify(second.previous))
		throw Error("Carry the exact prior summary into the next day.");
	if (
		JSON.stringify([...first.expectedAccounts].sort()) !==
		JSON.stringify([...second.expectedAccounts].sort())
	)
		throw Error("Account roster changed across days.");
	const reports = [
		first.previous,
		first.today,
		first.movements,
		second.today,
		second.movements,
	];
	if (new Set(reports.map((f) => f.id)).size !== reports.length)
		throw Error("Report ID reused across days.");
}

export function followClose(prior: Prior, text: string) {
	const packet = parse(text);
	if (Object.keys(packet).some((key) => key !== "inputs" && key !== "version"))
		throw Error("Use a fresh next-day input packet.");
	return reviewClose(JSON.stringify({ ...packet, prior }));
}
