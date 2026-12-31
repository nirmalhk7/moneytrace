import {
	type IncidentEvidence,
	type IncidentScenario,
	returnedEvent,
	traceColumnEvidence,
	verifyIncidentEvidence,
} from "@money-trace/domain";
import { useState } from "react";

import { request } from "../lib/api";
import { formatUsd } from "../lib/money";
import { EvidenceResult } from "./ColumnEvidenceReplay";
import { FundingLedgerLab } from "./FundingLedgerLab";

interface IncidentRun {
	evidence: IncidentEvidence;
	verification: { valid: boolean; findings: string[] };
}

const scenarios: Array<{
	id: IncidentScenario;
	title: string;
	detail: string;
}> = [
	{
		id: "lost_response",
		title: "Lose a payout response",
		detail: "Recover the accepted transfer with its original key.",
	},
	{
		id: "missing_ledger",
		title: "Drop a settlement posting",
		detail: "Repair once from the matching settlement report row.",
	},
	{
		id: "late_return",
		title: "Return after settlement",
		detail: "Replay a Column-shaped ACH return, delayed event, and duplicates.",
	},
];

export function FailureLabPanel({ enabled }: { enabled: boolean }) {
	const [busy, setBusy] = useState(false);
	const [run, setRun] = useState<IncidentRun | null>(null);
	const [error, setError] = useState("");

	async function runScenario(scenario: IncidentScenario): Promise<void> {
		setBusy(true);
		setError("");
		try {
			const result = await request<IncidentRun>("/api/incidents/runs", {
				method: "POST",
				body: JSON.stringify({ scenario }),
			});
			try {
				if (
					!result ||
					!result.evidence ||
					!Array.isArray(result.evidence.observations) ||
					result.evidence.observations.some(
						(observation) =>
							typeof observation.kind !== "string" ||
							typeof observation.value !== "string",
					)
				)
					throw new Error("Invalid observations");
				verifyIncidentEvidence(result.evidence);
			} catch {
				throw new Error(
					"Replay evidence is incomplete. Try the scenario again.",
				);
			}
			setRun(result);
		} catch (cause) {
			setError(
				cause instanceof Error ? cause.message : "Incident replay failed.",
			);
		} finally {
			setBusy(false);
		}
	}

	function downloadEvidence(): void {
		if (!run) return;
		const file = new Blob([`${JSON.stringify(run.evidence, null, 2)}\n`], {
			type: "application/json",
		});
		const url = URL.createObjectURL(file);
		const link = document.createElement("a");
		link.href = url;
		link.download = `money-trace-${run.evidence.scenario}-${run.evidence.runId}.json`;
		link.click();
		URL.revokeObjectURL(url);
	}

	const localVerification = run
		? verifyIncidentEvidence(run.evidence)
		: undefined;

	return (
		<section
			className="panel failure-lab-panel"
			id="failure-lab"
			tabIndex={-1}
			aria-labelledby="failure-lab-title"
		>
			<div className="failure-lab-copy">
				<h2 id="failure-lab-title">Can you break this payout?</h2>
				<p>Isolated replay · No Column requests</p>
				<p>
					Trigger a payment failure, inspect the ledger result, then verify the
					evidence outside this screen.
				</p>
				<div className="failure-lab-scenarios">
					{scenarios.map((scenario) => (
						<button
							key={scenario.id}
							type="button"
							className="button outline"
							disabled={!enabled || busy}
							onClick={() => void runScenario(scenario.id)}
						>
							<strong>{scenario.title}</strong>
							<span>{scenario.detail}</span>
						</button>
					))}
				</div>
				{busy && <output>Running isolated payout scenario…</output>}
				{error && (
					<p className="report-message error-message" role="alert">
						{error}
					</p>
				)}
				{run && (
					<div className="failure-lab-result">
						<output>
							{localVerification?.valid
								? "Evidence verified"
								: "Evidence needs review"}
						</output>
						<span>
							Run {run.evidence.runId} · {run.evidence.source} · payout $90.00
						</span>
						{!run.evidence.columnReplay && (
							<ol>
								{run.evidence.observations.map((observation) => (
									<li key={`${observation.sequence}-${observation.kind}`}>
										{observation.kind.replaceAll("_", " ")}: {observation.value}
									</li>
								))}
							</ol>
						)}
						{run.evidence.columnReplay && localVerification?.valid && (
							<ColumnReturnResult
								key={run.evidence.runId}
								evidence={run.evidence}
								replay={run.evidence.columnReplay}
							/>
						)}
						{localVerification?.findings.map((finding) => (
							<p className="report-message error-message" key={finding}>
								{finding}
							</p>
						))}
						<button
							type="button"
							className="button outline"
							onClick={downloadEvidence}
						>
							Download evidence JSON
						</button>
						<code>pnpm evidence:verify &lt;evidence.json&gt;</code>
					</div>
				)}
			</div>
			<FundingLedgerLab enabled={enabled} />
		</section>
	);
}

const caseStages = [
	{ id: "clean", name: "Clean settlement", deliveryCount: 1 },
	{ id: "duplicate", name: "Duplicate settlement", deliveryCount: 2 },
	{
		id: "return",
		name: "Late return",
		deliveryCount: Number.POSITIVE_INFINITY,
	},
] as const;

function ColumnReturnResult({
	evidence,
	replay,
}: {
	evidence: IncidentEvidence;
	replay: NonNullable<IncidentEvidence["columnReplay"]>;
}) {
	const [selectedStage, setSelectedStage] =
		useState<(typeof caseStages)[number]["id"]>("return");
	const stage =
		caseStages.find(({ id }) => id === selectedStage) ?? caseStages[2];
	const deliveries = replay.deliveries.slice(0, stage.deliveryCount);
	const includesReturn = selectedStage === "return";
	const report = includesReturn
		? replay.report
		: replay.report.filter(
				({ transaction_type }) => transaction_type !== returnedEvent,
			);
	const trace = traceColumnEvidence(
		replay.expected,
		deliveries.map(({ event }) => event),
		report,
	);
	const journals = evidence.journals.filter(
		({ sourceType }) => includesReturn || sourceType !== "payout_returned",
	);
	const opening = BigInt(evidence.openingBankCashMinor);
	const closing = journals
		.flatMap(({ lines }) => lines)
		.filter(({ account }) => account === "bank_cash")
		.reduce(
			(total, line) =>
				total + BigInt(line.debitMinor) - BigInt(line.creditMinor),
			opening,
		);

	return (
		<div className="column-evidence">
			<h3>Payout case file</h3>
			<p>Inspect recorded checkpoints from the same synthetic replay.</p>
			<p>
				Transfer {replay.expected.transferId} · Payout attempt{" "}
				{evidence.attemptIds[0]}
			</p>
			<nav className="column-evidence-controls" aria-label="Replay checkpoint">
				{caseStages.map(({ id, name }) => (
					<button
						key={id}
						type="button"
						className={
							id === selectedStage
								? "button primary small"
								: "button outline small"
						}
						aria-pressed={id === selectedStage}
						onClick={() => setSelectedStage(id)}
					>
						{name}
					</button>
				))}
			</nav>
			<div className="column-evidence-stages">
				<div>
					<h4>What the bank reported</h4>
					<ol>
						{trace.timeline.map((event) => (
							<li key={event.id}>
								{event.type.split(".").at(-1)}
								{event.returnCodes.length > 0 &&
									` · ${event.returnCodes.join(", ")}`}
								<span className="table-sub">
									{event.id} · {event.createdAt}
								</span>
							</li>
						))}
					</ol>
				</div>
				<div>
					<h4>What Moneytrace did</h4>
					<ol>
						{deliveries.map(({ event, deliveredAt, decision }) => (
							<li key={deliveredAt}>
								{event.type.split(".").at(-1)} ·{" "}
								{decision === "applied"
									? "posted"
									: decision === "duplicate"
										? "ignored duplicate"
										: "ignored older observation"}
								<span className="table-sub">
									{event.id} · delivered {deliveredAt}
								</span>
							</li>
						))}
					</ol>
				</div>
			</div>
			<p>
				Bank cash {formatUsd(opening)} → {formatUsd(closing)} ·{" "}
				{formatUsd(evidence.feeRevenueMinor)} fee retained · payable{" "}
				{includesReturn ? replay.obligationStatus : "paid"}
			</p>
			<details>
				<summary>Inspect local journal entries</summary>
				{journals.map(({ sourceId, sourceType, lines }) => (
					<div key={sourceType}>
						<p>
							{sourceType.replaceAll("_", " ")} · {sourceId}
						</p>
						<ul>
							{lines.map((line) => (
								<li key={line.account}>
									{line.account.replaceAll("_", " ")} · debit{" "}
									{formatUsd(line.debitMinor)} · credit{" "}
									{formatUsd(line.creditMinor)}
								</li>
							))}
						</ul>
					</div>
				))}
			</details>
			<EvidenceResult trace={trace} synthetic allowDownload={false} />
		</div>
	);
}
