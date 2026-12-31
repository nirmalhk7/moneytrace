import { useState } from "react";

type Stage =
	| "draft"
	| "approved"
	| "unknown"
	| "missing"
	| "settled"
	| "returned";
const snapshots: Record<
	Stage,
	{
		description: string;
		cash: string;
		reserved: string;
		payable: string;
		fee: string;
	}
> = {
	draft: {
		description: "Draft job: $100.00, including a $10.00 platform fee.",
		cash: "$1,000.00",
		reserved: "$0.00",
		payable: "$0.00",
		fee: "$0.00",
	},
	approved: {
		description: "Approved: a $90.00 contractor payable is ready.",
		cash: "$1,000.00",
		reserved: "$0.00",
		payable: "$90.00",
		fee: "$10.00",
	},
	unknown: {
		description:
			"Response lost: $90.00 remains reserved. Recover the same attempt before retrying.",
		cash: "$1,000.00",
		reserved: "$90.00",
		payable: "$90.00",
		fee: "$10.00",
	},
	missing: {
		description:
			"Synthetic report shows settlement, but the local settlement journal is missing. Review and repair the fixture.",
		cash: "$1,000.00",
		reserved: "$0.00",
		payable: "$90.00",
		fee: "$10.00",
	},
	settled: {
		description: "Simulated settlement: the $90.00 payable is paid.",
		cash: "$910.00",
		reserved: "$0.00",
		payable: "$0.00",
		fee: "$10.00",
	},
	returned: {
		description:
			"Simulated return: the $90.00 payable is due again; the platform fee remains earned.",
		cash: "$1,000.00",
		reserved: "$0.00",
		payable: "$90.00",
		fee: "$10.00",
	},
};

export function SyntheticPayoutJourney() {
	const [stage, setStage] = useState<Stage>("draft");
	const [attempt, setAttempt] = useState(1);
	const [history, setHistory] = useState<string[]>(["Synthetic draft created"]);
	const snapshot = snapshots[stage];
	function move(next: Stage, message: string) {
		setStage(next);
		setHistory((items) => [...items, message]);
	}
	function reset() {
		setAttempt(1);
		setStage("draft");
		setHistory(["Synthetic draft created"]);
	}
	return (
		<section className="panel" aria-labelledby="journey-title">
			<h2 id="journey-title">Synthetic payout workspace</h2>
			<p>
				Review a fixed $100 fixture job, a $90 contractor split, and a $10 fee.
				Changes stay in this tab and reset on reload; no payment is sent.
			</p>
			<p>
				<strong>Attempt {attempt}</strong> ·{" "}
				<output>{snapshot.description}</output>
			</p>
			<div className="column-evidence-controls">
				<button
					className="button primary small"
					type="button"
					disabled={stage !== "draft"}
					onClick={() => move("approved", "Synthetic job approved")}
				>
					Approve job
				</button>
				<button
					className="button outline small"
					type="button"
					disabled={stage !== "approved"}
					onClick={() => move("settled", "Synthetic payout settled")}
				>
					Settle normally
				</button>
				<button
					className="button outline small"
					type="button"
					disabled={stage !== "approved"}
					onClick={() => move("unknown", "Synthetic response lost")}
				>
					Simulate lost response
				</button>
				<button
					className="button outline small"
					type="button"
					disabled={stage !== "unknown"}
					onClick={() => move("settled", "Same synthetic attempt recovered")}
				>
					Recover same attempt
				</button>
				<button
					className="button outline small"
					type="button"
					disabled={stage !== "approved"}
					onClick={() =>
						move("missing", "Synthetic settlement journal missing")
					}
				>
					Simulate missing ledger
				</button>
				<button
					className="button outline small"
					type="button"
					disabled={stage !== "missing"}
					onClick={() =>
						move("settled", "Synthetic ledger repaired from fixture report")
					}
				>
					Repair synthetic ledger
				</button>
				<button
					className="button outline small"
					type="button"
					disabled={stage !== "settled"}
					onClick={() => move("returned", "Synthetic late return")}
				>
					Simulate late return
				</button>
				<button
					className="button outline small"
					type="button"
					disabled={stage !== "returned"}
					onClick={() => {
						setAttempt((value) => value + 1);
						move("approved", "Synthetic returned payable retried");
					}}
				>
					Retry returned payable
				</button>
				<button className="button outline small" type="button" onClick={reset}>
					Reset walkthrough
				</button>
			</div>
			<h3>Modeled ledger snapshot</h3>
			<p>
				Bank cash {snapshot.cash} · reserved {snapshot.reserved} · contractor
				payable {snapshot.payable} · earned fee {snapshot.fee}
			</p>
			<h3>Synthetic activity</h3>
			<ol>
				{history.map((item, index) => (
					<li key={`${index}-${item}`}>{item}</li>
				))}
			</ol>
		</section>
	);
}
