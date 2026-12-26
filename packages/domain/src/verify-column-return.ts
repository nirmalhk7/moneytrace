import {
	type ColumnObservation,
	type ColumnReturnReplay,
	returnedEvent,
	settledEvent,
	traceColumnEvidence,
} from "./column-evidence";
import type { IncidentEvidence } from "./incident-evidence";

export function validateColumnReturnReplay(
	evidence: IncidentEvidence,
	replay: ColumnReturnReplay,
): string[] {
	const findings: string[] = [];
	if (
		evidence.scenario !== "late_return" ||
		!hasMatchingIdentity(evidence, replay)
	) {
		findings.push(
			"Column replay must describe one payout attempt and transfer.",
		);
	}
	const trace = traceColumnEvidence(
		replay.expected,
		replay.deliveries.map(({ event }) => event),
		replay.report,
	);
	if (!hasCorroboratedReturn(trace, replay)) {
		findings.push(
			"Column replay must corroborate settlement and return and reopen the payable.",
		);
	}
	if (!validDeliveryDecisions(replay)) {
		findings.push(
			"Column replay delivery timestamps or recorded decisions disagree with the events.",
		);
	}
	const journalTypes = [
		"payout_submitted",
		"payout_settled",
		"payout_returned",
	];
	for (const type of journalTypes) {
		const journals = evidence.journals.filter(
			({ sourceType }) => sourceType === type,
		);
		if (
			journals.length !== 1 ||
			journals[0]?.sourceId !== evidence.attemptIds[0]
		) {
			findings.push(
				`Column replay must have one ${type} journal for the same attempt.`,
			);
		}
	}
	const lines =
		evidence.journals.find(({ sourceType }) => sourceType === "payout_returned")
			?.lines ?? [];
	if (!hasReturnJournal(lines, evidence.amountMinor)) {
		findings.push(
			"Column replay must restore the exact bank cash and contractor payable.",
		);
	}
	return findings;
}

function hasReturnJournal(
	lines: IncidentEvidence["journals"][number]["lines"],
	amount: string,
): boolean {
	if (lines.length !== 2) return false;
	const cashRestored = lines.some(
		(line) =>
			line.account === "bank_cash" &&
			line.debitMinor === amount &&
			line.creditMinor === "0",
	);
	if (!cashRestored) return false;
	return lines.some(
		(line) =>
			line.account === "contractor_payable" &&
			line.creditMinor === amount &&
			line.debitMinor === "0",
	);
}

function hasMatchingIdentity(
	evidence: IncidentEvidence,
	replay: ColumnReturnReplay,
): boolean {
	const oneAttempt = () =>
		evidence.attemptIds.length === 1 && replay.attemptCount === 1;
	const oneTransfer = () =>
		evidence.requestKeys.length === 1 && evidence.transferIds.length === 1;
	const matchingTransfer = () =>
		evidence.transferIds[0] === replay.expected.transferId &&
		evidence.amountMinor === replay.expected.amountMinor;
	return oneAttempt() && oneTransfer() && matchingTransfer();
}

function hasCorroboratedReturn(
	trace: ReturnType<typeof traceColumnEvidence>,
	replay: ColumnReturnReplay,
): boolean {
	const matchedStages = () =>
		trace.status === "Return observed" &&
		!trace.stages.some(
			(stage) => stage.result !== "Event and report row correlate",
		);
	const reopened = () =>
		replay.attemptStatus === "returned" && replay.obligationStatus === "due";
	const matchingReturn = () =>
		trace.timeline.some(
			(event) =>
				event.type === returnedEvent &&
				event.returnCodes.includes(replay.returnCode),
		);
	return matchedStages() && reopened() && matchingReturn();
}

function validDeliveryDecisions(replay: ColumnReturnReplay): boolean {
	const seen = new Set<string>();
	const applied: string[] = [];
	const decisions = new Set<string>();
	let newestEvent = "";
	let latestDelivery = 0;
	for (const { event, deliveredAt, decision } of replay.deliveries) {
		const timestamp = Date.parse(deliveredAt);
		if (
			!validDeliveryTime(
				timestamp,
				latestDelivery,
				event,
				replay.expected.transferId,
			)
		)
			return false;
		latestDelivery = timestamp;
		const expectedDecision = seen.has(event.id)
			? "duplicate"
			: event.createdAt <= newestEvent
				? "older_observation"
				: "applied";
		if (decision !== expectedDecision) return false;
		decisions.add(decision);
		seen.add(event.id);
		if (decision === "applied") {
			applied.push(event.type);
			newestEvent = event.createdAt;
		}
	}
	return (
		applied.join(",") === `${settledEvent},${returnedEvent}` &&
		decisions.has("duplicate") &&
		decisions.has("older_observation")
	);
}

function validDeliveryTime(
	timestamp: number,
	latestDelivery: number,
	event: ColumnObservation,
	expectedTransfer: string,
): boolean {
	if (!Number.isFinite(timestamp) || timestamp <= latestDelivery) return false;
	const createdAt = Date.parse(event.createdAt);
	if (!Number.isFinite(createdAt) || timestamp < createdAt) return false;
	return event.transferId === expectedTransfer;
}
