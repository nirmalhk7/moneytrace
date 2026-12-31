import { useState } from "react";
import { correctReview } from "../lib/close-review";
import { formatUsd } from "../lib/money";
import { sampleCorrection } from "../lib/receipt-fixture";
import type { Prior } from "../lib/receipt-review";
import type { ReviewProps } from "./ReceiptQueue";

function Changes({ old, current }: { old: Prior; current: Prior }) {
	const totals = (day: Prior) =>
		new Map(day.queue?.totals.map((t) => [t.customer, t.cents]));
	const before = totals(old);
	const after = totals(current);
	const customers = new Set([...before.keys(), ...after.keys()]);
	const initial = new Map(old.queue?.items.map((i) => [i.transfer, i]));
	return (
		<div>
			<strong>Through {current.inputs.today.from_date}</strong>
			{[...customers].map((c) => {
				const original = BigInt(before.get(c) ?? "0");
				const updated = BigInt(after.get(c) ?? "0");
				return (
					<p key={c}>
						{c} · {formatUsd(original)} → {formatUsd(updated)} · change{" "}
						{formatUsd(updated - original)}
					</p>
				);
			})}
			{current.queue?.items.map((item) => {
				const was = initial.get(item.transfer);
				if (JSON.stringify(was) === JSON.stringify(item)) return null;
				return (
					<p key={item.transfer}>
						{item.transfer} · {was?.status} → {item.status} {item.customer} ·{" "}
						{item.reason}
					</p>
				);
			})}
			{old.history?.map((d) => (
				<p key={JSON.stringify(d)}>
					Original note · {d.transfer} · {d.decision} · {d.note}
				</p>
			))}
		</div>
	);
}

export function DirectoryCorrection({ review, update }: ReviewProps) {
	const [text, setText] = useState("");
	const [error, setError] = useState("");
	const { prior, revision } = review;
	if (!prior) return null;
	if (revision?.original.prior) {
		const { original, change } = revision;
		return (
			<section aria-label="Directory comparison">
				<h4>Directory correction · {change.day}</h4>
				<p>
					{change.source} · {change.reason}
				</p>
				{change.numbers.map((n) => (
					<p key={n.id}>
						{n.bank} · {n.id} ·{" "}
						{original.prior?.inputs.registry?.numbers
							.filter((old) => old.id === n.id)
							.map((old) => old.customer)
							.join(" / ") || "Unknown"}{" "}
						→ {n.customer}
					</p>
				))}
				<Changes old={revision.original.prior} current={prior} />
				<Changes old={original} current={review} />
				<p>
					Original notes are preserved with their source day. Both bank reports
					and expected receipts are unchanged.
				</p>
				<button
					type="button"
					className="button outline small"
					onClick={() => update(original)}
				>
					Return to original review
				</button>
			</section>
		);
	}
	function compare() {
		try {
			update(correctReview(review, text));
			setError("");
		} catch (e) {
			setError(e instanceof Error ? e.message : "Check correction");
		}
	}
	return (
		<details>
			<summary>Correct the original receiving directory</summary>
			<p>
				Supply fictional replacement mappings for {prior.inputs.today.from_date}{" "}
				with a source and reason. We recheck both days against the original
				expected receipts. Download the comparison to keep both versions.
			</p>
			<button
				type="button"
				className="button outline small"
				onClick={() => {
					setText(JSON.stringify(sampleCorrection, null, 2));
					setError("");
				}}
			>
				Load March 8 correction
			</button>
			<textarea
				rows={9}
				aria-label="Directory correction evidence"
				value={text}
				onChange={(e) => {
					setText(e.target.value);
					setError("");
				}}
			/>
			<button type="button" className="button primary" onClick={compare}>
				Recompute both days
			</button>
			{error && <p role="alert">Unverified · {error}</p>}
		</details>
	);
}
