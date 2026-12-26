import { useState } from "react";

type HoldState = "available" | "held" | "initiated" | "canceled";

export function HeldAchDemo() {
	const [state, setState] = useState<HoldState>("available");
	const available =
		state === "held" || state === "initiated" ? "$60.00" : "$100.00";
	const holding = state === "held" ? "$40.00" : "$0.00";
	return (
		<section className="column-evidence" aria-labelledby="held-ach-title">
			<h3 id="held-ach-title">Synthetic held ACH credit</h3>
			<p>
				Model a $40 outgoing credit against $100 of synthetic funds. A hold
				reserves the credit; clearing initiates it, while cancellation restores
				the held amount. This browser-only model sends no requests.
			</p>
			<p>
				<output>
					State: {state} · Available: {available} · Holding: {holding}
				</output>
			</p>
			<div className="column-evidence-controls">
				<button
					type="button"
					className="button outline small"
					disabled={state !== "available"}
					onClick={() => setState("held")}
				>
					Create synthetic hold
				</button>
				<button
					type="button"
					className="button outline small"
					disabled={state !== "held"}
					onClick={() => setState("initiated")}
				>
					Clear synthetic hold
				</button>
				<button
					type="button"
					className="button outline small"
					disabled={state !== "held"}
					onClick={() => setState("canceled")}
				>
					Cancel synthetic hold
				</button>
				<button
					type="button"
					className="button outline small"
					onClick={() => setState("available")}
				>
					Reset held ACH
				</button>
			</div>
			<p>
				Clearing begins initiation; this model does not claim settlement.
				Incoming external ACH debits may still draw held funds.{" "}
				<a href="https://docs.column.com/api/ach-transfer/clear-a-held-ach-transfer/">
					Column’s held ACH documentation
				</a>
			</p>
		</section>
	);
}
