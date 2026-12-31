import { useState } from "react";
import { useEvidenceRequest } from "../hooks/useEvidenceRequest";
import { request } from "../lib/api";
import { downloadJson } from "../lib/download";

type Lookup = {
	id: string;
	kind: "returns" | "deliveries";
	transferId: string;
	state: "ready" | "complete" | "uncertain";
	pages: number;
	reason: string | null;
	reviewReason: string | null;
	evidence: Array<{ page: number; observed: Array<Record<string, unknown>> }>;
};

export function ColumnEvidenceLookup() {
	const [kind, setKind] = useState<"returns" | "deliveries">("returns");
	const [transferId, setTransferId] = useState("");
	const [eventId, setEventId] = useState("");
	const [from, setFrom] = useState("");
	const [to, setTo] = useState("");
	const [runId, setRunId] = useState("");
	const [run, setRun] = useState<Lookup | null>(null);
	const { busy, error, setError, perform, createRun } = useEvidenceRequest();
	function resetLookup() {
		setRun(null);
		setRunId("");
		setError("");
	}
	async function create() {
		const input = lookupInput({ kind, transferId, eventId, from, to });
		const result = await createRun(
			"/api/column/lookups",
			input,
			"Could not start lookup.",
		);
		if (result) {
			setRunId(result.id);
			setRun(null);
		}
	}
	async function read(advance: boolean) {
		const result = await perform(
			() => readLookup(runId, advance),
			"Could not load evidence.",
		);
		if (result) setRun(result);
	}

	return (
		<section className="panel" aria-labelledby="lookup-title">
			<div className="section-kicker">READ-ONLY SANDBOX EVIDENCE</div>
			<h2 id="lookup-title">Inspect returns and delivery attempts</h2>
			<p>
				Fetch recorded return processing or delivery attempts for a known
				payout. This is review evidence only: no money moves and no beneficiary
				details change. Results may lag and page exhaustion does not establish
				provider completeness.
			</p>
			<label>
				Evidence type{" "}
				<select
					value={kind}
					disabled={busy}
					onChange={(e) => {
						setKind(e.target.value as typeof kind);
						resetLookup();
					}}
				>
					<option value="returns">ACH returns</option>
					<option value="deliveries">Webhook deliveries</option>
				</select>
			</label>
			<label>
				Transfer ID{" "}
				<input
					className="text-input"
					value={transferId}
					disabled={busy}
					onChange={(e) => {
						setTransferId(e.target.value);
						resetLookup();
					}}
					placeholder="acht_…"
				/>
			</label>
			{kind === "returns" ? (
				<div className="column-evidence-form">
					<label>
						From UTC{" "}
						<input
							className="text-input"
							value={from}
							disabled={busy}
							onChange={(e) => {
								setFrom(e.target.value);
								resetLookup();
							}}
							placeholder="2026-12-01T00:00:00Z"
						/>
					</label>
					<label>
						Through UTC{" "}
						<input
							className="text-input"
							value={to}
							disabled={busy}
							onChange={(e) => {
								setTo(e.target.value);
								resetLookup();
							}}
							placeholder="2026-12-31T23:59:59Z"
						/>
					</label>
				</div>
			) : (
				<label>
					Known event ID{" "}
					<input
						className="text-input"
						value={eventId}
						disabled={busy}
						onChange={(e) => {
							setEventId(e.target.value);
							resetLookup();
						}}
						placeholder="evt_…"
					/>
				</label>
			)}
			<button
				className="button outline"
				type="button"
				disabled={
					busy ||
					!transferId.trim() ||
					(kind === "returns" ? !from.trim() || !to.trim() : !eventId.trim())
				}
				onClick={() => void create()}
			>
				Create lookup
			</button>
			<label>
				Lookup ID{" "}
				<input
					className="text-input"
					value={runId}
					disabled={busy}
					onChange={(e) => {
						setRunId(e.target.value);
						setRun(null);
					}}
				/>
			</label>
			<button
				className="button outline"
				type="button"
				disabled={busy || !runId.trim()}
				onClick={() => void read(false)}
			>
				Load saved evidence
			</button>{" "}
			<button
				className="button outline"
				type="button"
				disabled={
					busy || !runId.trim() || Boolean(run && run.state !== "ready")
				}
				onClick={() => void read(true)}
			>
				Fetch evidence
			</button>
			{error && (
				<p role="alert" className="report-message error-message">
					{error}
				</p>
			)}
			{run && <LookupResults run={run} />}
		</section>
	);
}

function LookupResults({ run }: { run: Lookup }) {
	return (
		<div>
			<button
				type="button"
				className="button outline"
				onClick={() =>
					downloadJson(`lookup-review-${run.id}.json`, {
						source: "sandbox-lookup-unverified",
						scope: run,
						disclaimer:
							"This export may contain provider data. It does not prove completeness or release quarantine.",
					})
				}
			>
				Export lookup review evidence
			</button>
			<p>
				{run.kind} for {run.transferId} · {run.state} · {run.pages} pages.{" "}
				{run.reason}
			</p>
			{run.reviewReason && <p role="alert">{run.reviewReason}</p>}
			<p>
				Return disputes and changes to beneficiary details require operator
				review. Evidence does not change payout or ledger state.
			</p>
			{run.evidence.map((page) => (
				<div key={page.page}>
					<h3>Page {page.page}</h3>
					{page.observed.length === 0 ? (
						<p>No matching records on this page.</p>
					) : (
						<pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
							{JSON.stringify(page.observed, null, 2)}
						</pre>
					)}
				</div>
			))}
		</div>
	);
}

function lookupInput(input: {
	kind: "returns" | "deliveries";
	transferId: string;
	eventId: string;
	from: string;
	to: string;
}) {
	const transferId = input.transferId.trim();
	return input.kind === "returns"
		? {
				kind: input.kind,
				transferId,
				from: input.from.trim(),
				to: input.to.trim(),
			}
		: { kind: input.kind, transferId, eventId: input.eventId.trim() };
}
function readLookup(runId: string, advance: boolean) {
	return request<Lookup>(
		`/api/column/lookups/${encodeURIComponent(runId.trim())}${advance ? "/advance" : ""}`,
		advance ? { method: "POST" } : {},
	);
}
