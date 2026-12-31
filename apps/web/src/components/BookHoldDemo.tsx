import { useState } from "react";
import { ActionControls } from "./ActionControls";

type Phase = "ready" | "held" | "resized" | "cleared";

export function BookHoldDemo() {
	const [phase, setPhase] = useState<Phase>("ready");
	const holding = phase === "held" ? 40 : phase === "resized" ? 60 : 0;
	const sent = phase === "cleared" ? 35 : 0;
	const available = 100 - holding - sent;
	return (
		<section className="column-evidence" aria-labelledby="book-title">
			<h3 id="book-title">Synthetic book hold and partial clear</h3>
			<p>
				Start with $100, hold $40, resize the hold to $60, then model a $35
				clear. The remaining $25 is released in this simplified example; it is
				not a verified provider response.
			</p>
			<ActionControls
				state={phase}
				setState={setPhase}
				actions={[
					["Hold $40", "ready", "held"],
					["Resize to $60", "held", "resized"],
					["Clear $35", "resized", "cleared"],
					["Reset book model", null, "ready"],
				]}
			/>
			<p>
				<output>
					Available ${available}.00 · Holding ${holding}.00 · Modeled receiver $
					{sent}.00
				</output>
			</p>
			<p>
				No transfer is sent.{" "}
				<a href="https://docs.column.com/guides/book-transfers-and-holds/">
					Column book hold guide
				</a>
			</p>
		</section>
	);
}
