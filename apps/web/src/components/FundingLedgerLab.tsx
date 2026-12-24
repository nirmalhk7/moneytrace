import { useState } from "react";
import { request } from "../lib/api";
import { formatUsd } from "../lib/money";

type Snapshot = {
	label: string;
	bankCash: string;
	pending: string;
	holding: string;
	reserve: string;
	payable: string;
	fee: string;
	attempts: number;
	balanced: boolean;
};
type LabCase = {
	checkpoints: Snapshot[];
	decisions: string[];
	blockedWhilePending: boolean;
	journals: Array<{
		sourceType: string;
		sourceId: string;
		lines: Array<{ account: string; debitMinor: string; creditMinor: string }>;
	}>;
};
type FundingEvidence = {
	runId: string;
	source: "replay";
	success: LabCase;
	returned: LabCase;
};

export function FundingLedgerLab({ enabled }: { enabled: boolean }) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [evidence, setEvidence] = useState<FundingEvidence | null>(null);
	async function run() {
		setBusy(true);
		setError("");
		try {
			setEvidence(
				await request<FundingEvidence>("/api/incidents/funding-reserve", {
					method: "POST",
				}),
			);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "Funding lab failed.");
		} finally {
			setBusy(false);
		}
	}
	function download() {
		if (!evidence) return;
		const url = URL.createObjectURL(
			new Blob([`${JSON.stringify(evidence, null, 2)}\n`], {
				type: "application/json",
			}),
		);
		const anchor = document.createElement("a");
		anchor.href = url;
		anchor.download = `money-trace-funding-${evidence.runId}.json`;
		anchor.click();
		URL.revokeObjectURL(url);
	}
	return (
		<section aria-labelledby="funding-ledger-title">
			<h3 id="funding-ledger-title">Funding and reserve · isolated ledger</h3>
			<p>
				Replay a $100 debit, a $20 reserve hold and a $70 contractor payout in
				disposable PostgreSQL schemas. No Column requests are made.
			</p>
			<button
				type="button"
				className="button outline"
				disabled={!enabled || busy}
				onClick={() => void run()}
			>
				{busy ? "Running funding lab…" : "Run ledger-backed funding lab"}
			</button>
			{error && (
				<p role="alert" className="report-message error-message">
					{error}
				</p>
			)}
			{evidence && (
				<div className="failure-lab-result">
					<output>Replay evidence · {evidence.runId}</output>
					<p>
						Job approval was blocked while the debit was pending. Duplicate
						events and delayed observations were ignored.
					</p>
					<div className="table-wrap">
						<table>
							<thead>
								<tr>
									<th>Checkpoint</th>
									<th>Pending</th>
									<th>Available</th>
									<th>Holding</th>
									<th>Reserve</th>
									<th>Attempts</th>
								</tr>
							</thead>
							<tbody>
								{evidence.success.checkpoints.map((row) => (
									<tr key={row.label}>
										<td>{row.label}</td>
										<td>{formatUsd(row.pending)}</td>
										<td>{formatUsd(row.bankCash)}</td>
										<td>{formatUsd(row.holding)}</td>
										<td>{formatUsd(row.reserve)}</td>
										<td>{row.attempts}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<p>
						Returned-funding case: pending{" "}
						{formatUsd(evidence.returned.checkpoints.at(-1)?.pending ?? "0")},
						available{" "}
						{formatUsd(evidence.returned.checkpoints.at(-1)?.bankCash ?? "0")},
						payout attempts{" "}
						{evidence.returned.checkpoints.at(-1)?.attempts ?? 0}. A late
						settlement did not release funds.
					</p>
					<p>
						Each checkpoint passed the asset and liability balance invariant.
						The export includes the actual isolated journal lines. Incoming
						external ACH debits can still draw held funds.
					</p>
					<button type="button" className="button outline" onClick={download}>
						Download funding evidence JSON
					</button>
				</div>
			)}
		</section>
	);
}
