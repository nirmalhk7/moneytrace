import { useState } from "react";
import { downloadJson } from "../lib/download";

const cases = {
	lost: {
		title: "Lost response",
		detail:
			"The modeled payout may have been accepted. Keep $90 reserved and recover the same attempt before retrying.",
		journal: "No submission journal is assumed while the outcome is unknown.",
	},
	missing: {
		title: "Missing settlement journal",
		detail:
			"The synthetic report shows a $90 debit, but the settlement journal is absent. Investigate before recording a repair.",
		journal: "Expected settlement journal: missing · report row: -$90.00.",
	},
	returned: {
		title: "Late return",
		detail:
			"A synthetic R02 return follows settlement. The $90 payable is due again; the $10 fee remains earned.",
		journal:
			"Return journal: debit bank cash $90.00 · credit contractor payable $90.00.",
	},
} as const;
type Case = keyof typeof cases;

export function SyntheticFailureLab() {
	const [selected, setSelected] = useState<Case>("lost");
	const current = cases[selected];
	return (
		<section
			className="column-evidence"
			aria-labelledby="synthetic-failure-title"
		>
			<h3 id="synthetic-failure-title">Failure lab · synthetic evidence</h3>
			<p>
				Choose a case to inspect its modeled ledger decision. Each case is local
				to this tab and does not call Column.
			</p>
			<div className="column-evidence-controls">
				{(Object.keys(cases) as Case[]).map((key) => (
					<button
						key={key}
						type="button"
						className="button outline small"
						aria-pressed={selected === key}
						onClick={() => setSelected(key)}
					>
						{cases[key].title}
					</button>
				))}
			</div>
			<div className="column-evidence-result" aria-live="polite">
				<strong>{current.title}</strong>
				<p>{current.detail}</p>
				<p>{current.journal}</p>
				<button
					type="button"
					className="button outline small"
					onClick={() =>
						downloadJson(`moneytrace-synthetic-${selected}.json`, {
							source: "browser-only-synthetic-fixture",
							scenario: selected,
							...current,
						})
					}
				>
					Download synthetic evidence
				</button>
				{selected === "returned" && (
					<p>
						Targeted synthetic return evidence: transfer{" "}
						<code>acht_fixture_return</code> · return code R02 · source: local
						fixture.{" "}
						<a href="https://docs.column.com/api/ach-return/get-an-ach-return/">
							Column return lookup reference
						</a>
					</p>
				)}
			</div>
		</section>
	);
}
