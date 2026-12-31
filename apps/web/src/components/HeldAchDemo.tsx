import { useState } from "react";
import { ActionControls } from "./ActionControls";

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
			<ActionControls
				state={state}
				setState={setState}
				actions={[
					["Create synthetic hold", "available", "held"],
					["Clear synthetic hold", "held", "initiated"],
					["Cancel synthetic hold", "held", "canceled"],
					["Reset held ACH", null, "available"],
				]}
			/>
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
