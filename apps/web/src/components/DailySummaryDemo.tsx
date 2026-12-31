import { useState } from "react";
import { auditDailyCompleteness } from "../lib/daily-completeness";

const scope = {
	account: "bacc_daily_demo",
	date: "2026-03-08",
	timeZone: "America/New_York",
	opening: { available: "1000000", pending: "0", locked: "0", holding: "0" },
};

// Keep the reference totals independent of the selected transaction fixture.
const summary = JSON.stringify({
	bank_account_id: "bacc_daily_demo",
	date: "2026-03-08",
	time_zone: "America/New_York",
	currency: "USD",
	transaction_count: 3,
	available_balance_open: 1000000,
	available_balance_credit: 9000,
	available_balance_debit: -11500,
	available_balance_close: 997500,
	pending_balance_open: 0,
	pending_balance_credit: 2500,
	pending_balance_debit: 0,
	pending_balance_close: 2500,
	locked_balance_open: 0,
	locked_balance_credit: 0,
	locked_balance_debit: 0,
	locked_balance_close: 0,
	holding_balance_open: 0,
	holding_balance_credit: 0,
	holding_balance_debit: 0,
	holding_balance_close: 0,
});

function transactionReport(scenario: string) {
	const amount = scenario === "altered" ? 4500 : 9000;
	const debit = {
		bank_account_id: scope.account,
		currency: "USD",
		transaction_id: "acht_daily",
		transaction_type: "ach.outgoing_transfer.settled",
		effective_at_utc: "2026-03-08T06:30:00Z",
		available_amount: -amount,
		available_balance: 1000000 - amount,
		pending_amount: 0,
		pending_balance: 0,
		locked_amount: 0,
		locked_balance: 0,
		holding_amount: 0,
		holding_balance: 0,
	};
	const returned = {
		...debit,
		transaction_type: "ach.outgoing_transfer.returned",
		effective_at_utc: "2026-03-08T07:30:00Z",
		available_amount: amount,
		available_balance: 1000000,
	};
	const hold = {
		...debit,
		transaction_id: "book_daily",
		transaction_type: "book_transfer.hold",
		effective_at_utc: "2026-03-09T03:30:00Z",
		available_amount: -2500,
		available_balance: 997500,
		pending_amount: 2500,
		pending_balance: 2500,
	};
	return JSON.stringify(
		scenario === "omitted" ? [hold] : [debit, returned, hold],
	);
}

const statusLabels = {
	consistent: "Daily totals agree",
	mismatch: "Daily totals differ",
	unverified: "Daily totals unverified",
};

export function DailySummaryDemo() {
	const [scenario, setScenario] = useState("intact");
	const result = auditDailyCompleteness({
		...scope,
		report: transactionReport(scenario),
		summary: scenario === "missing" ? "" : summary,
	});
	return (
		<section className="column-evidence" aria-labelledby="daily-summary-title">
			<h3 id="daily-summary-title">Compare a synthetic daily summary</h3>
			<p>
				{scope.account} · {scope.date} · {scope.timeZone} · USD
			</p>
			<p>
				A $90 debit and return cancel out. A separate $25 hold leaves $9,975
				available. Change the transaction rows and compare them with the same
				independent summary.
			</p>
			<label>
				Daily report scenario{" "}
				<select
					value={scenario}
					onChange={(event) => setScenario(event.target.value)}
				>
					<option value="intact">All three transactions</option>
					<option value="omitted">Omit the debit and return</option>
					<option value="altered">Change both amounts to $45</option>
					<option value="missing">Remove the daily summary</option>
				</select>
			</label>
			<p>
				<output>{statusLabels[result.status]}</output>
			</p>
			{result.issues.length > 0 && (
				<ul>
					{result.issues.map((issue) => (
						<li key={issue}>{issue}</li>
					))}
				</ul>
			)}
			{result.checks.length > 0 && (
				<details>
					<summary>Compare all {result.checks.length} fields</summary>
					<div className="table-wrap">
						<table>
							<caption>Transaction count and signed amounts in cents</caption>
							<thead>
								<tr>
									<th>Field</th>
									<th>Summary</th>
									<th>Report</th>
								</tr>
							</thead>
							<tbody>
								{result.checks.map(({ label, expected, observed }) => (
									<tr key={label}>
										<th scope="row">{label}</th>
										<td>{expected}</td>
										<td>{observed}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</details>
			)}
			<p>
				Matching totals cannot identify a specific transfer, prove every row is
				present or authorize a payout.
			</p>
		</section>
	);
}
