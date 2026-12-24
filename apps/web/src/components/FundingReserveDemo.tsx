import {
	type FundingEvent,
	type ReserveAction,
	syntheticBalances,
} from "@money-trace/domain";
import { useState } from "react";
import { formatUsd } from "../lib/money";
import { ScenarioControls } from "./ScenarioControls";

const pending: FundingEvent = {
	id: "event-pending",
	transferId: "acht_synthetic_debit",
	amount: 10000n,
	kind: "pending",
};
const settled: FundingEvent = {
	...pending,
	id: "event-settled",
	kind: "settled",
};
const returned: FundingEvent = {
	...pending,
	id: "event-returned",
	kind: "returned",
};
const scenarios = [
	{ label: "Debit pending", events: [pending] },
	{ label: "Funds available", events: [settled, pending, settled] },
	{ label: "Debit returned", events: [returned, settled, pending] },
];

export function FundingReserveDemo() {
	const [index, setIndex] = useState(0);
	const [reserve, setReserve] = useState<ReserveAction>("none");
	const [paid, setPaid] = useState(false);
	const scenario = scenarios[index] ?? {
		label: "Debit pending",
		events: [pending],
	};
	const state = syntheticBalances(scenario.events, reserve, paid);
	function select(next: number) {
		setIndex(next);
		setReserve("none");
		setPaid(false);
	}
	return (
		<section className="column-evidence" aria-labelledby="funding-demo-title">
			<h3 id="funding-demo-title">Synthetic funding and reserve</h3>
			<p>
				A modeled $100 debit funds a $70 contractor payout and a $20 reserve.
				This browser-only exercise sends no transfers and does not authenticate
				events. Each scenario resets the model; it does not represent a return
				after a payout.
			</p>
			<ScenarioControls
				label="Funding scenarios"
				options={scenarios.map((item) => item.label)}
				selected={index}
				onSelect={select}
			/>
			<p>
				Model evidence: <strong>{state.status}</strong> · {state.uniqueEvents}{" "}
				distinct observations · {state.duplicates} duplicate deliveries. These
				simplified fixtures can arrive out of order; they are not raw Column
				events.
			</p>
			<p>
				Pending: <strong>{formatUsd(state.pending)}</strong> · Available:{" "}
				<strong>{formatUsd(state.available)}</strong> · Holding:{" "}
				<strong>{formatUsd(state.holding)}</strong> · Simulated payout:{" "}
				<strong>{formatUsd(state.paid)}</strong>
			</p>
			<p>
				{state.eligible
					? "Matched settled evidence permits a simulated payout."
					: "Payout blocked until matched funds-available evidence; a return also blocks it."}
			</p>
			<div className="column-evidence-controls">
				<button
					type="button"
					className="button outline small"
					disabled={!state.eligible || reserve !== "none" || paid}
					onClick={() => setReserve("hold")}
				>
					Simulate $20 hold
				</button>
				<button
					type="button"
					className="button outline small"
					disabled={reserve !== "hold" || paid}
					onClick={() => setReserve("cancel")}
				>
					Cancel hold
				</button>
				<button
					type="button"
					className="button outline small"
					disabled={!state.eligible || paid}
					onClick={() => setPaid(true)}
				>
					Simulate $70 payout
				</button>
			</div>
			<p>
				Holding funds are unavailable for developer-initiated transfers;
				incoming external ACH debits may still draw them. This model does not
				test Column or the production ledger.
			</p>
		</section>
	);
}
