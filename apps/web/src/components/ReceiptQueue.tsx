import { type FormEvent, useState } from "react";
import { returnDay } from "../lib/close-fixture";
import {
	closeText,
	followClose,
	recordDecision,
	type reviewClose,
} from "../lib/close-review";
import { formatUsd } from "../lib/money";
import { registryFor } from "../lib/receipt-matching";
import { DirectoryCorrection } from "./DirectoryCorrection";

type Review = ReturnType<typeof reviewClose>;
export type ReviewProps = { review: Review; update: (next: Review) => void };

function ReceiptHistory({
	review,
	update,
	transfer,
}: ReviewProps & { transfer: string }) {
	const [message, setMessage] = useState("");
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const data = new FormData(event.currentTarget);
		try {
			const next = recordDecision(review, {
				transfer,
				decision: String(data.get("decision")),
				note: String(data.get("note")).trim(),
			});
			update(next);
			setMessage(
				next === review
					? "Disposition already recorded."
					: "Recorded locally. Download to keep this history.",
			);
			event.currentTarget.reset();
		} catch {
			setMessage("Use a nonblank note and valid reference. Check packet size.");
		}
	}
	return (
		<>
			<ol>
				{review.history
					?.filter((entry) => entry.transfer === transfer)
					.map((entry) => (
						<li key={JSON.stringify(entry)}>
							{entry.decision} · {entry.note}
						</li>
					))}
			</ol>
			<form onSubmit={submit} className="close-actions">
				<label>
					Disposition{" "}
					<select name="decision">
						<option value="wait">Wait for evidence</option>
						<option value="escalate">Escalate</option>
					</select>
				</label>
				<label>
					Review note <input required name="note" maxLength={500} />
				</label>
				<button type="submit" className="button outline small">
					Record disposition
				</button>
			</form>
			<output>{message}</output>
		</>
	);
}

export function ReceiptQueue({ review, update }: ReviewProps) {
	const [only, setOnly] = useState(false);
	const { queue, inputs } = review;
	if (!queue) return null;
	const count = queue.items.filter((item) => item.status === "Suspense").length;
	return (
		<section aria-label="Receipt review">
			<h3>Incoming receipts · {count} in suspense</h3>
			<p>
				Only complete directories matching the reporting scope supply
				references. Totals exclude returns and uncertain credits. They cannot
				establish available funds.
			</p>
			{review.prior && (
				<div>
					Prior close · {review.prior.inputs.today.from_date} ·{" "}
					{review.prior.inputs.movements.id}
					{review.prior.accounts.flatMap((a) =>
						a.issues.map((issue) => (
							<p key={a.account + issue} className="close-issue">
								Prior {a.account} · {issue}
							</p>
						)),
					)}
					{review.prior.queue?.totals.map((t) => (
						<p key={t.customer}>
							{t.customer} previously attributed {formatUsd(t.cents)}
						</p>
					))}
				</div>
			)}
			{queue.totals.map((t) => (
				<p key={t.customer}>
					<strong>
						{t.customer} · {formatUsd(t.cents)}
					</strong>{" "}
					attributed through {inputs.today.from_date}
				</p>
			))}
			<label>
				<input
					type="checkbox"
					checked={only}
					onChange={(e) => setOnly(e.target.checked)}
				/>{" "}
				Show suspense only
			</label>
			{queue.items
				.filter((item) => !only || item.status === "Suspense")
				.map((item) => (
					<details key={item.transfer} className="close-account">
						<summary>
							{item.transfer || "Missing transfer ID"} · {item.status}{" "}
							{item.customer}
						</summary>
						<p>{item.reason}</p>
						{review.prior && (
							<>
								<p>
									Prior status ·{" "}
									{review.prior.queue?.items.find(
										(old) => old.transfer === item.transfer,
									)?.status ?? "No prior receipt"}
								</p>
								{review.prior.history
									?.filter((d) => d.transfer === item.transfer)
									.map((d) => (
										<p key={JSON.stringify(d)}>
											Prior note · {d.decision} · {d.note}
										</p>
									))}
								<Sources
									inputs={review.prior.inputs}
									rows={item.priorRows ?? []}
									transfer={item.transfer}
								/>
							</>
						)}
						<Sources
							inputs={inputs}
							rows={item.rows}
							transfer={item.transfer}
						/>
						{!review.revision && item.transfer.trim() && (
							<ReceiptHistory
								review={review}
								update={update}
								transfer={item.transfer}
							/>
						)}
					</details>
				))}
			<DirectoryCorrection review={review} update={update} />
			{!review.prior && <ContinueReview review={review} update={update} />}
		</section>
	);
}

function Sources({
	inputs,
	rows,
	transfer,
}: { inputs: Review["inputs"]; rows: string[]; transfer: string }) {
	const directory = registryFor(inputs);
	return (
		<>
			{directory?.references
				.filter((ref) => ref.transfer === transfer)
				.map((ref, i) => (
					<p key={JSON.stringify([ref, i + 1])}>
						Expected {ref.customer} · {ref.number} · {formatUsd(ref.cents)}
					</p>
				))}
			{rows.map((line) => {
				const row = inputs.movements.rows[Number(line) - 1];
				return (
					<p key={line}>
						{inputs.movements.id} row {line} · {row?.bank_account_id} ·{" "}
						{row?.account_number_id || "No number ID"} · {row?.transaction_type}{" "}
						· {row?.effective_at_utc} · {row?.available_amount} cents
						{directory?.numbers
							.filter((n) => n.id === row?.account_number_id)
							.map((n, i) => (
								<span key={JSON.stringify([n, i + 1])}>
									<br />
									Directory · {n.bank} · {n.id} · {n.customer}
								</span>
							))}
					</p>
				);
			})}
		</>
	);
}

function ContinueReview({ review, update }: ReviewProps) {
	const [text, setText] = useState("");
	const [error, setError] = useState("");
	function follow() {
		try {
			update(followClose(review, text));
		} catch (cause) {
			setError(
				cause instanceof Error ? cause.message : "Check next-day evidence.",
			);
		}
	}
	return (
		<details>
			<summary>Check the next day for returns</summary>
			<p>
				Paste a fresh fictional packet with the identical prior summary. The
				sample follows March 8 receipts. Download to keep both days and their
				notes.
			</p>
			<button
				className="button outline small"
				type="button"
				onClick={() => {
					setText(closeText(returnDay()));
					setError("");
				}}
			>
				Load March 9 return
			</button>
			<textarea
				aria-label="Next day input"
				rows={6}
				value={text}
				onChange={(e) => {
					setText(e.target.value);
					setError("");
				}}
			/>
			<button className="button primary" type="button" onClick={follow}>
				Compare both days
			</button>
			{error && <p role="alert">Unverified · {error}</p>}
		</details>
	);
}
