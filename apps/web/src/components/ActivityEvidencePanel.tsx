import { useState } from "react";
import { useEvidenceRequest } from "../hooks/useEvidenceRequest";
import { request } from "../lib/api";
import { downloadJson } from "../lib/download";
type Activity = {
	activity_line_item_id: string;
	transaction_id: string;
	amount: number;
	settlement_date: string;
	type: string;
};
type Run = {
	id: string;
	bankAccountId: string;
	transferId: string;
	status: "ready" | "complete" | "partial";
	pages: number;
	rowCount: number;
	rows: Activity[];
	rowsLimited: boolean;
};
export function ActivityEvidencePanel() {
	const [transferId, setTransferId] = useState("");
	const [from, setFrom] = useState("");
	const [to, setTo] = useState("");
	const [runId, setRunId] = useState("");
	const [run, setRun] = useState<Run | null>(null);
	const { busy, error, setError, perform, createRun } = useEvidenceRequest();
	function resetRun() {
		setRunId("");
		setRun(null);
		setError("");
	}
	async function create() {
		const result = await createRun(
			"/api/column/activity-runs",
			{ transferId: transferId.trim(), from: from.trim(), to: to.trim() },
			"Unable to start activity run.",
		);
		if (result) {
			setRunId(result.id);
			setRun(null);
		}
	}
	async function read(advance: boolean) {
		const result = await perform(
			() =>
				request<Run>(
					`/api/column/activity-runs/${encodeURIComponent(runId.trim())}${advance ? "/advance" : ""}`,
					advance ? { method: "POST" } : {},
				),
			"Unable to read activities.",
		);
		if (result) setRun(result);
	}
	async function exportEvidence() {
		const data = await perform(
			() =>
				request<{ completeness: "partial" | "pages_exhausted" }>(
					`/api/column/activity-runs/${encodeURIComponent(runId.trim())}/export`,
				),
			"Unable to export activities.",
		);
		if (data) downloadJson(`activity-${data.completeness}-${runId}.json`, data);
	}

	return (
		<section className="panel" aria-labelledby="activity-evidence-title">
			<div className="section-kicker">LOCAL SANDBOX EVIDENCE</div>
			<h2 id="activity-evidence-title">Inspect account activities</h2>
			<p>
				Enable local evidence tools on the loopback server. Activities are
				eventually consistent, may lag minutes, and can combine transfers into a
				batch. Ending pagination does not prove all activity has appeared.
			</p>
			<div className="column-evidence-form">
				<label>
					Transfer ID
					<input
						className="text-input"
						value={transferId}
						disabled={busy}
						onChange={(e) => {
							setTransferId(e.target.value);
							resetRun();
						}}
					/>
				</label>
				<label>
					From, inclusive
					<input
						className="text-input"
						value={from}
						disabled={busy}
						onChange={(e) => {
							setFrom(e.target.value);
							resetRun();
						}}
						placeholder="2026-12-01T00:00:00Z"
					/>
				</label>
				<label>
					To, exclusive
					<input
						className="text-input"
						value={to}
						disabled={busy}
						onChange={(e) => {
							setTo(e.target.value);
							resetRun();
						}}
						placeholder="2026-12-31T00:00:00Z"
					/>
				</label>
			</div>
			<button
				type="button"
				className="button outline"
				disabled={busy || !transferId.trim() || !from.trim() || !to.trim()}
				onClick={() => void create()}
			>
				Create activity run
			</button>
			<label>
				Activity run ID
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
				type="button"
				className="button outline"
				disabled={busy || !runId.trim()}
				onClick={() => void read(false)}
			>
				Load activity run
			</button>{" "}
			<button
				type="button"
				className="button outline"
				disabled={
					busy || !runId.trim() || Boolean(run && run.status !== "ready")
				}
				onClick={() => void read(true)}
			>
				Fetch activity page
			</button>{" "}
			<button
				type="button"
				className="button outline"
				disabled={busy || !run}
				onClick={() => void exportEvidence()}
			>
				Export activity evidence
			</button>
			{error && <p role="alert">{error}</p>}
			{run && <ActivityResults run={run} />}
		</section>
	);
}
function ActivityResults({ run }: { run: Run }) {
	return (
		<div>
			<p>
				{run.bankAccountId} · payout {run.transferId} · {run.status} ·{" "}
				{run.pages} pages · {run.rowCount} rows
				{run.rowsLimited ? " · first 100 shown" : ""}
			</p>
			<p>
				Export includes only stored rows and labels unfinished runs partial.
				Results remain subject to provider lag and are not authenticated.
			</p>
			<ul>
				{run.rows.map((row) => (
					<li key={row.activity_line_item_id}>
						{row.settlement_date} · {row.type} · {row.transaction_id} ·{" "}
						{row.amount} cents
					</li>
				))}
			</ul>
		</div>
	);
}
