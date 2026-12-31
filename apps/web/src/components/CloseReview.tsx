import { useState } from "react";
import { closeFixture } from "../lib/close-fixture";
import { closeText, reviewClose } from "../lib/close-review";
import { downloadJson } from "../lib/download";
import "./close-review.css";

type Review = ReturnType<typeof reviewClose>;
const presets = {
	gap: "One-cent opening gap",
	omitted: "Missing offsetting pair",
	partial: "Truncated file",
	clean: "Balanced day",
};

function AccountReview({
	item,
	review,
}: { item: Review["accounts"][number]; review: Review }) {
	const { previous, today, movements } = review.inputs;
	return (
		<details className="close-account" open={item.status !== "consistent"}>
			<summary>
				{item.account} · {item.status} · {item.transactionRows.length} movements
			</summary>
			<p>
				{previous.id} row {item.previousRows.join(", ") || "missing"} →{" "}
				{today.id} row {item.summaryRows.join(", ") || "missing"}
			</p>
			{item.issues.map((issue) => (
				<p key={issue} className="close-issue">
					{issue}
				</p>
			))}
			{item.status === "mismatch" && (
				<p>
					Compare the cited rows and request corrected reports before relying on
					the totals.
				</p>
			)}
			{item.transactionRows.map((line) => {
				const row = movements.rows[Number(line) - 1];
				return (
					<p key={line}>
						{movements.id} row {line} · {row?.transaction_id} ·{" "}
						{row?.transaction_type} · {row?.effective_at_utc} ·{" "}
						{row?.available_amount} available cents
					</p>
				);
			})}
			{item.checks.length > 0 && (
				<div className="table-wrap">
					<table>
						<caption>
							USD cents except count. Carry compares prior close with current
							open.
						</caption>
						<thead>
							<tr>
								<th>Check</th>
								<th>Prior / summary</th>
								<th>Open / observed</th>
							</tr>
						</thead>
						<tbody>
							{item.checks.map((check) => (
								<tr key={check.label}>
									<th scope="row">
										{check.label}
										{check.expected !== check.observed ? " · differs" : ""}
									</th>
									<td>{check.expected}</td>
									<td>{check.observed}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</details>
	);
}

function Results({ review }: { review: Review }) {
	const [only, setOnly] = useState(false);
	const { previous, today, movements } = review.inputs;
	const exceptions = review.accounts.filter((a) => a.status !== "consistent");
	return (
		<>
			<p>
				{previous.from_date} → {today.from_date} · {today.time_zone} · USD
			</p>
			<p>
				Completed reports ·{" "}
				{[previous, today, movements]
					.map((r) => `${r.id} (${r.row_count} rows)`)
					.join(" · ")}
			</p>
			<output>
				{exceptions.length} of {review.accounts.length} accounts need review
			</output>
			<label>
				<input
					type="checkbox"
					checked={only}
					onChange={(e) => setOnly(e.target.checked)}
				/>{" "}
				Show exceptions only
			</label>
			{(only ? exceptions : review.accounts).map((item) => (
				<AccountReview key={item.account} item={item} review={review} />
			))}
			<button
				type="button"
				className="button outline"
				onClick={() => downloadJson("moneytrace-close.json", review)}
			>
				Download close evidence
			</button>
		</>
	);
}

export function CloseReview() {
	const [selected, setSelected] = useState("gap");
	const [text, setText] = useState(() => closeText(closeFixture()));
	const [result, setResult] = useState<Review | null>(null);
	const [error, setError] = useState("");
	function change(input: string, preset = "") {
		setSelected(preset);
		setText(input);
		setResult(null);
		setError("");
	}
	function run() {
		try {
			setResult(reviewClose(text));
			setError("");
		} catch (cause) {
			setResult(null);
			setError(
				cause instanceof Error ? cause.message : "Unable to read evidence.",
			);
		}
	}
	return (
		<section className="close-review" aria-labelledby="close-heading">
			<h2 id="close-heading">Review a daily close</h2>
			<p>
				Can the books disagree when every daily total matches? Compare two
				account summaries with the second day’s transactions, including accounts
				with no activity.
			</p>
			<div className="close-actions">
				{Object.entries(presets).map(([key, label]) => (
					<button
						type="button"
						className="button outline small"
						key={key}
						aria-pressed={selected === key}
						onClick={() => change(closeText(closeFixture(key)), key)}
					>
						{label}
					</button>
				))}
			</div>
			<details>
				<summary>Inspect inputs or paste a saved review</summary>
				<p>
					Fictional JSON only. Quote counts and amounts in cents. Paste the
					whole download to recompute and compare it locally. To investigate a
					correction, edit a fresh input packet.
				</p>
				<textarea
					aria-label="Synthetic close packet"
					rows={10}
					value={text}
					onChange={(e) => change(e.target.value)}
					spellCheck={false}
				/>
			</details>
			<button type="button" className="button primary" onClick={run}>
				Run close review
			</button>
			{error && <p role="alert">Unverified · {error}</p>}
			{result && <Results review={result} />}
			<p>
				Synthetic evidence only. Agreement cannot prove file authenticity,
				payment attribution or payout eligibility. No ledger changes.
			</p>
		</section>
	);
}
