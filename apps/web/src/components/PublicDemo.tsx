import { useState } from "react";
import { AccountReportDemo } from "./AccountReportDemo";
import { BookHoldDemo } from "./BookHoldDemo";
import { ColumnEvidenceReplay } from "./ColumnEvidenceReplay";
import { HeldAchDemo } from "./HeldAchDemo";
import { InboundAchDemo } from "./InboundAchDemo";
import { SyntheticFailureLab } from "./SyntheticFailureLab";
import { TargetedReturnDemo } from "./TargetedReturnDemo";

type Stage = "draft" | "approved" | "unknown" | "settled" | "returned";

// Each mounted instance is a separate, ephemeral model; it never calls the API.
export function PublicDemo() {
	const [stage, setStage] = useState<Stage>("draft");
	const [attempt, setAttempt] = useState(1);
	const status: Record<Stage, string> = {
		draft: "Draft job: $100.00, including a $10.00 platform fee.",
		approved: "Approved: a $90.00 contractor payable is ready.",
		unknown:
			"Response lost: $90.00 remains reserved. Recover the same attempt before retrying.",
		settled: "Simulated settlement: the $90.00 payable is paid.",
		returned:
			"Simulated return: the $90.00 payable is due again; the platform fee remains earned.",
	};
	return (
		<main className="main-content column-evidence-demo">
			<h1>Money Trace</h1>
			<p>Public demo · synthetic data · no provider connection</p>
			<section className="panel" aria-labelledby="journey-title">
				<h2 id="journey-title">A payout from approval to recovery</h2>
				<p>
					Explore a modeled $100 job. Changes stay in this tab and reset on
					reload; no payment is sent.
				</p>
				<p>
					<strong>Attempt {attempt}</strong> · <output>{status[stage]}</output>
				</p>
				<div className="column-evidence-controls">
					<button
						className="button primary small"
						type="button"
						disabled={stage !== "draft"}
						onClick={() => setStage("approved")}
					>
						Approve job
					</button>
					<button
						className="button outline small"
						type="button"
						disabled={stage !== "approved"}
						onClick={() => setStage("unknown")}
					>
						Simulate lost response
					</button>
					<button
						className="button outline small"
						type="button"
						disabled={stage !== "unknown"}
						onClick={() => setStage("settled")}
					>
						Recover same attempt
					</button>
					<button
						className="button outline small"
						type="button"
						disabled={stage !== "settled"}
						onClick={() => setStage("returned")}
					>
						Simulate late return
					</button>
					<button
						className="button outline small"
						type="button"
						disabled={stage !== "returned"}
						onClick={() => {
							setAttempt((value) => value + 1);
							setStage("approved");
						}}
					>
						Retry returned payable
					</button>
					<button
						className="button outline small"
						type="button"
						onClick={() => {
							setAttempt(1);
							setStage("draft");
						}}
					>
						Reset walkthrough
					</button>
				</div>
			</section>
			<ColumnEvidenceReplay fixtureOnly />
			<SyntheticFailureLab />
			<TargetedReturnDemo />
			<HeldAchDemo />
			<InboundAchDemo />
			<BookHoldDemo />
			<AccountReportDemo />
		</main>
	);
}
