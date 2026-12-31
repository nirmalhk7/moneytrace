import { type FormEvent, useState } from "react";
import { recordDecision, type reviewClose } from "../lib/close-review";
import { formatUsd } from "../lib/money";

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
				Customer references apply to this synthetic reporting day only. Totals
				exclude returns and uncertain credits. They cannot establish available
				funds.
			</p>
			{queue.totals.map((t) => (
				<p key={t.customer}>
					<strong>
						{t.customer} · {formatUsd(t.cents)}
					</strong>{" "}
					attributed in this file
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
						{inputs.registry?.references
							.filter((ref) => ref.transfer === item.transfer)
							.map((ref, i) => (
								<p key={JSON.stringify([ref, i + 1])}>
									Expected {ref.customer} · {ref.number} ·{" "}
									{formatUsd(ref.cents)}
								</p>
							))}
						{item.rows.map((line) => {
							const row = inputs.movements.rows[Number(line) - 1];
							return (
								<p key={line}>
									{inputs.movements.id} row {line} · {row?.bank_account_id} ·{" "}
									{row?.account_number_id || "No number ID"} ·{" "}
									{row?.transaction_type} · {row?.effective_at_utc} ·{" "}
									{row?.available_amount} cents
									{inputs.registry?.numbers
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
						{item.transfer.trim() && (
							<ReceiptHistory
								review={review}
								update={update}
								transfer={item.transfer}
							/>
						)}
					</details>
				))}
		</section>
	);
}
