import "./column-evidence.css";
import {
	demoExpected,
	demoSteps,
	parseColumnEvents,
	parseUsdAmount,
	returnedEvent,
	traceColumnEvidence,
} from "@money-trace/domain";
import { type FormEvent, useState } from "react";
import { formatUsd } from "../lib/money";
import { parseColumnReportJson } from "../lib/reconciliation";
import { FundingReserveDemo } from "./FundingReserveDemo";
import { ScenarioControls } from "./ScenarioControls";

type Trace = ReturnType<typeof traceColumnEvidence>;
const maxFileSize = 5_000_000;

export function ColumnEvidenceReplay({
	fixtureOnly = false,
}: { fixtureOnly?: boolean }) {
	const [step, setStep] = useState<number | null>(null);
	const [upload, setUpload] = useState<Trace | null>(null);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const fixture = step === null ? undefined : demoSteps[step];
	const trace = fixture
		? traceColumnEvidence(
				demoExpected,
				parseColumnEvents(JSON.stringify(fixture.events)),
				fixture.report,
			)
		: upload;

	async function compareFiles(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const data = new FormData(event.currentTarget);
		setBusy(true);
		setError("");
		setStep(null);
		setUpload(null);
		try {
			const expected = {
				transferId: String(data.get("transfer")).trim(),
				bankAccountId: String(data.get("account")).trim(),
				amountMinor: parseUsdAmount(
					String(data.get("amount")).trim(),
				).toString(),
			};
			if (
				!expected.transferId ||
				!expected.bankAccountId ||
				expected.amountMinor === "0"
			) {
				throw new Error(
					"Enter the transfer ID, bank account ID, and a positive payout amount.",
				);
			}
			const [events, rows] = await Promise.all([
				readEvidenceFile(data.get("events")),
				readEvidenceFile(data.get("report")),
			]);
			setUpload(
				traceColumnEvidence(
					expected,
					parseColumnEvents(events),
					parseColumnReportJson(rows).rows,
				),
			);
		} catch (cause) {
			setError(
				cause instanceof Error ? cause.message : "Could not compare evidence.",
			);
		} finally {
			setBusy(false);
		}
	}

	function showDemo() {
		setStep(0);
		setUpload(null);
		setError("");
	}

	return (
		<section
			className="column-evidence"
			aria-labelledby="column-evidence-heading"
		>
			<h3 id="column-evidence-heading">Payout case file</h3>
			<p>
				Trace one expected ACH payout through event deliveries and an account
				transaction report.{" "}
				{fixtureOnly
					? "This walkthrough uses synthetic data only."
					: "Files stay in this tab."}
			</p>
			<button
				type="button"
				className="button outline"
				onClick={showDemo}
				disabled={busy}
			>
				Run synthetic walkthrough
			</button>
			{!fixtureOnly && (
				<EvidenceFiles
					busy={busy}
					onSubmit={(event) => void compareFiles(event)}
				/>
			)}
			{error && (
				<p className="report-message error-message" role="alert">
					{error}
				</p>
			)}
			{step !== null && (
				<ScenarioControls
					label="Synthetic walkthrough steps"
					options={demoSteps.map((item) => item.title)}
					selected={step}
					onSelect={setStep}
				/>
			)}
			{trace && <EvidenceResult trace={trace} synthetic={Boolean(fixture)} />}
			<FundingReserveDemo />
		</section>
	);
}

function EvidenceFiles({
	busy,
	onSubmit,
}: {
	busy: boolean;
	onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
	return (
		<details>
			<summary>Compare your JSON files</summary>
			<form className="column-evidence-form" onSubmit={onSubmit}>
				<label>
					Expected transfer ID
					<input
						className="text-input"
						name="transfer"
						required
						maxLength={160}
					/>
				</label>
				<label>
					Expected bank account ID
					<input
						className="text-input"
						name="account"
						required
						maxLength={160}
					/>
				</label>
				<label>
					Expected payout (USD)
					<input
						className="text-input"
						name="amount"
						inputMode="decimal"
						required
						maxLength={24}
					/>
				</label>
				<label>
					Column events JSON
					<input
						className="report-file-input"
						name="events"
						type="file"
						accept=".json,application/json"
						required
					/>
				</label>
				<label>
					Column transaction report JSON
					<input
						className="report-file-input"
						name="report"
						type="file"
						accept=".json,application/json"
						required
					/>
				</label>
				<button type="submit" className="button primary" disabled={busy}>
					{busy ? "Comparing…" : "Compare evidence"}
				</button>
			</form>
		</details>
	);
}

async function readEvidenceFile(
	file: FormDataEntryValue | null,
): Promise<string> {
	if (!(file instanceof File) || file.size === 0)
		throw new Error("Select two nonempty JSON files.");
	if (file.size > maxFileSize)
		throw new Error("Choose evidence files up to 5 MB each.");
	return file.text();
}

export function EvidenceResult({
	trace,
	synthetic,
	allowDownload = true,
}: { trace: Trace; synthetic: boolean; allowDownload?: boolean }) {
	const source = synthetic ? "synthetic fixture" : "user-supplied files";
	const duplicates = trace.deliveries.filter(
		(event) => event.disposition === "duplicate",
	).length;
	const correlatedRows = trace.stages
		.filter((stage) => stage.result === "Event and report row correlate")
		.flatMap((stage) => stage.rows);
	const availableChange = correlatedRows.reduce(
		(total, row) => total + BigInt(row.available_amount),
		0n,
	);
	return (
		<div className="column-evidence-result">
			<output>
				<strong>{trace.status}</strong>
			</output>
			<p>
				{formatUsd(trace.expected.amountMinor)} · {trace.expected.transferId} ·{" "}
				{source}
			</p>
			{trace.reviewReasons.length > 0 && (
				<ul>
					{trace.reviewReasons.map((reason) => (
						<li key={reason}>{reason}</li>
					))}
				</ul>
			)}
			<p>
				<strong>Next step</strong> {nextStep(trace)}
			</p>
			<div className="column-evidence-stages">
				{trace.stages.map((stage) => (
					<div key={stage.type}>
						<h4>{stage.type === returnedEvent ? "Return" : "Settlement"}</h4>
						<p>{stage.result}</p>
						{stage.events.map((event) => (
							<p className="table-sub" key={event.id}>
								{event.id}
								{event.returnCodes.length > 0 &&
									` · ${event.returnCodes.join(", ")}`}
							</p>
						))}
						{stage.rows.map((row) => (
							<p className="table-sub" key={row.rowNumber}>
								Row {row.rowNumber} · {formatUsd(row.available_amount)}{" "}
								available balance change · {row.bank_account_id} ·{" "}
								{row.effective_at}
							</p>
						))}
					</div>
				))}
			</div>
			{correlatedRows.length > 0 && trace.reviewReasons.length === 0 && (
				<p>
					Available balance change across correlated rows{" "}
					<strong>{formatUsd(availableChange)}</strong>
				</p>
			)}
			<p className="report-hint">
				This comparison looks for one signed USD available-balance change per
				stage. Check the full report when balance changes span other rows or
				buckets.
			</p>
			<div className="column-evidence-stages">
				<details>
					<summary>
						Delivery order · {duplicates} duplicate{duplicates === 1 ? "" : "s"}
					</summary>
					<ol>
						{trace.deliveries.map((event) => (
							<li key={`${event.id}-${event.deliveryPosition}`}>
								{shortType(event.type)} · {event.id} · {event.disposition}
							</li>
						))}
					</ol>
				</details>
				<details>
					<summary>Provider timeline · {trace.timeline.length} events</summary>
					<ol>
						{trace.timeline.map((event) => (
							<li key={event.id}>
								{shortType(event.type)} · {event.createdAt}
							</li>
						))}
					</ol>
				</details>
			</div>
			<p className="report-hint">
				Results cover the supplied files. Event authenticity and report coverage
				are unverified.
			</p>
			{allowDownload && (
				<button
					type="button"
					className="button outline small"
					onClick={() => downloadTrace(trace, source)}
				>
					Download trace JSON
				</button>
			)}
		</div>
	);
}

function nextStep(trace: Trace): string {
	const observed = trace.stages.filter(
		(stage) => stage.events.length || stage.rows.length,
	);
	if (
		trace.reviewReasons.length ||
		observed.some(
			(stage) =>
				stage.rows.length > 0 &&
				stage.result !== "Event and report row correlate",
		)
	) {
		return "Review the conflicting or incomplete evidence before changing the ledger or retrying.";
	}
	if (!observed.length || observed.some((stage) => stage.rows.length === 0)) {
		return "Wait for a report that includes the missing evidence, then compare again.";
	}
	if (trace.status === "Return observed") {
		return "Review the returned payout and its payable before deciding whether to retry.";
	}
	return "Keep the settlement evidence with this payout.";
}

function shortType(type: string) {
	return type.split(".").at(-1)?.replaceAll("_", " ");
}

function downloadTrace(trace: Trace, source: string) {
	const blob = new Blob([JSON.stringify({ ...trace, source }, null, 2)], {
		type: "application/json",
	});
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = "money-trace-column-evidence.json";
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
