import { useState } from "react";

export function AccountReportDemo() {
	const [includeReturn, setIncludeReturn] = useState(true);
	const reportDelta = includeReturn ? 0 : -90;
	const journalDelta = 0;
	return (
		<section className="column-evidence" aria-labelledby="account-report-title">
			<h3 id="account-report-title">
				Synthetic account-wide report comparison
			</h3>
			<p>
				Opening available balance $10,000.00. This complete fixture contains a
				$90 settlement debit and a $90 return credit for one modeled account.
			</p>
			<button
				type="button"
				className="button outline small"
				aria-pressed={!includeReturn}
				onClick={() => setIncludeReturn((value) => !value)}
			>
				{includeReturn ? "Hide return report row" : "Restore return report row"}
			</button>
			<p>
				<output>
					Report change {reportDelta < 0 ? "-$90.00" : "$0.00"} · journal change
					$0.00 ·{" "}
					{reportDelta === journalDelta
						? "matched fixture"
						: "difference requires review"}
				</output>
			</p>
			<p>
				Closing report balance: ${10000 + reportDelta}.00. This arithmetic
				exercise does not establish statement completeness or provider
				authenticity.{" "}
				<a href="https://docs.column.com/guides/reporting/">
					Column reporting guide
				</a>
			</p>
		</section>
	);
}
