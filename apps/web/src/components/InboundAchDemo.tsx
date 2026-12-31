import { useState } from "react";
import { PositivePayPreview } from "./PositivePayPreview";

type Direction = "credit" | "debit";
type Phase = "scheduled" | "settled" | "returned";

export function InboundAchDemo() {
	const [direction, setDirection] = useState<Direction>("credit");
	const [phase, setPhase] = useState<Phase>("scheduled");
	const balance =
		phase === "settled" ? (direction === "credit" ? 130 : 70) : 100;
	function select(next: Direction) {
		setDirection(next);
		setPhase("scheduled");
	}
	return (
		<section className="column-evidence" aria-labelledby="inbound-title">
			<h3 id="inbound-title">Synthetic incoming ACH</h3>
			<p>
				Model an incoming $30 credit or debit against a $100 opening balance.
				Scheduled items do not change this model’s balance; a modeled return
				reverses the settled item. No provider request is made.
			</p>
			<div className="column-evidence-controls">
				<button
					type="button"
					className="button outline small"
					aria-pressed={direction === "credit"}
					onClick={() => select("credit")}
				>
					Incoming credit
				</button>
				<button
					type="button"
					className="button outline small"
					aria-pressed={direction === "debit"}
					onClick={() => select("debit")}
				>
					Incoming debit
				</button>
				<button
					type="button"
					className="button outline small"
					disabled={phase !== "scheduled"}
					onClick={() => setPhase("settled")}
				>
					Simulate processing
				</button>
				<button
					type="button"
					className="button outline small"
					disabled={phase !== "settled"}
					onClick={() => setPhase("returned")}
				>
					Simulate return
				</button>
			</div>
			<p>
				<output>
					Modeled {direction}: {phase} · balance ${balance}.00
				</output>
			</p>
			<p>
				Timing and return eligibility are simplified, not a verification of
				Column.{" "}
				<a href="https://docs.column.com/guides/sandbox-and-testing/">
					Column sandbox simulation guide
				</a>
			</p>
			<PositivePayPreview />
		</section>
	);
}
