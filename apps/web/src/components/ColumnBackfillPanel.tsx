import { useState } from "react";
import { useEvidenceRequest } from "../hooks/useEvidenceRequest";
import { request } from "../lib/api";
import { downloadJson } from "../lib/download";

type Backfill = {
	id: string;
	transferId: string;
	complete: boolean;
	pages: number;
	eventCount: number;
	eventListLimited: boolean;
	events: Array<{
		id: string;
		type: string;
		source: string;
		disposition: string;
		reason: string | null;
		disputed: boolean;
		nocChangeCode: string | null;
		returnCodes: string[];
	}>;
};
export function ColumnBackfillPanel() {
	const [transferId, setTransferId] = useState("");
	const [from, setFrom] = useState("");
	const [to, setTo] = useState("");
	const [runId, setRunId] = useState("");
	const [run, setRun] = useState<Backfill | null>(null);
	const { busy, error, perform, createRun } = useEvidenceRequest();
	async function create() {
		const result = await createRun(
			"/api/column/backfills",
			{ transferId: transferId.trim(), from: from.trim(), to: to.trim() },
			"Unable to start backfill.",
		);
		if (result) {
			setRunId(result.id);
			setRun(null);
		}
	}
	async function advance() {
		const result = await perform(async () => {
			await request(
				`/api/column/backfills/${encodeURIComponent(runId.trim())}/advance`,
				{ method: "POST" },
			);
			return request<Backfill>(
				`/api/column/backfills/${encodeURIComponent(runId.trim())}`,
			);
		}, "Unable to fetch page.");
		if (result) setRun(result);
	}

	return (
		<section className="panel" aria-labelledby="backfill-title">
			<div className="section-kicker">READ-ONLY SANDBOX EVENT API</div>
			<h2 id="backfill-title">Recover event evidence</h2>
			<p>
				Start with a known Column payout and a fixed UTC time window. Each page
				uses a sandbox-key-guarded GET; no transfer is created. Save the run ID
				to resume.
			</p>
			<div className="column-evidence-form">
				<label>
					Transfer ID
					<input
						className="text-input"
						value={transferId}
						onChange={(event) => setTransferId(event.target.value)}
						placeholder="acht_…"
					/>
				</label>
				<label>
					From UTC
					<input
						className="text-input"
						value={from}
						onChange={(event) => setFrom(event.target.value)}
						placeholder="2026-12-01T00:00:00Z"
					/>
				</label>
				<label>
					Through UTC
					<input
						className="text-input"
						value={to}
						onChange={(event) => setTo(event.target.value)}
						placeholder="2026-12-31T23:59:59Z"
					/>
				</label>
			</div>
			<button
				className="button outline"
				type="button"
				disabled={busy || !transferId.trim() || !from.trim() || !to.trim()}
				onClick={() => void create()}
			>
				Create backfill
			</button>
			<label>
				Backfill run ID
				<input
					className="text-input"
					value={runId}
					onChange={(event) => {
						setRunId(event.target.value);
						setRun(null);
					}}
				/>
			</label>
			<button
				className="button outline"
				type="button"
				disabled={busy || !runId.trim() || Boolean(run?.complete)}
				onClick={() => void advance()}
			>
				Fetch next page
			</button>
			{error && (
				<p role="alert" className="report-message error-message">
					{error}
				</p>
			)}
			{run && <BackfillResults run={run} />}
		</section>
	);
}

function BackfillResults({ run }: { run: Backfill }) {
	return (
		<div>
			<button
				type="button"
				className="button outline"
				onClick={() =>
					downloadJson(`event-review-${run.id}.json`, {
						source: "sandbox-events-unverified",
						scope: run,
						disclaimer:
							"Only displayed observations are exported; no authentication or completeness is established, and this does not release quarantine.",
					})
				}
			>
				Export visible review evidence
			</button>
			<p>
				{run.complete
					? "Requested window paged to completion"
					: "More pages remain"}{" "}
				· {run.pages} pages · {run.eventCount} observations
			</p>
			<p>
				Review outcomes are not proof of provider completeness or authenticity.
				The latest 100 observations for this transfer may include webhooks and
				other runs.
			</p>
			<ul>
				{run.events.map((event) => (
					<li key={event.id}>
						{event.type} · {event.disposition}
						{event.disputed ? " · conflicting ID" : ""}
						{event.reason ? ` · ${event.reason}` : ""}
						{event.nocChangeCode ? ` · NOC ${event.nocChangeCode}` : ""}
						{event.returnCodes?.length
							? ` · ${event.returnCodes.join(", ")}`
							: ""}
					</li>
				))}
			</ul>
		</div>
	);
}
