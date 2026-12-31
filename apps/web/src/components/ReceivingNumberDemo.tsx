import { useState } from "react";
import { auditDailyCompleteness } from "../lib/daily-completeness";

const account = "account_demo";
const alder = "number_alder";
const clover = "number_clover";

const scope = {
	account,
	date: "2026-03-08",
	timeZone: "America/New_York",
	opening: { available: "0", pending: "0", locked: "0", holding: "0" },
};

const dailySummary = JSON.stringify({
	bank_account_id: account,
	date: scope.date,
	time_zone: scope.timeZone,
	currency: "USD",
	transaction_count: 2,
	available_balance_open: 0,
	available_balance_credit: 6000,
	available_balance_debit: 0,
	available_balance_close: 6000,
	pending_balance_open: 0,
	pending_balance_credit: 0,
	pending_balance_debit: 0,
	pending_balance_close: 0,
	locked_balance_open: 0,
	locked_balance_credit: 0,
	locked_balance_debit: 0,
	locked_balance_close: 0,
	holding_balance_open: 0,
	holding_balance_credit: 0,
	holding_balance_debit: 0,
	holding_balance_close: 0,
});

// The transaction references and number registry are independent of the report.
const reference: Record<string, string> = {
	credit_one: alder,
	credit_two: clover,
};
type Registry = Record<string, readonly string[]>;
const registry: Registry = { [alder]: [account], [clover]: [account] };
type Scenario = {
	label: string;
	reported?: readonly [string, string | undefined];
	secondExpected?: string | null;
	registry?: Registry;
};
const correct: Scenario = { label: "Both IDs as expected" };
const scenarios: Record<string, Scenario> = {
	correct,
	swapped: { label: "Swap receiving IDs", reported: [clover, alder] },
	repeated: { label: "Repeat one reported ID", reported: [alder, alder] },
	shared: {
		label: "Both credits expected at one ID",
		reported: [alder, alder],
		secondExpected: alder,
	},
	"missing-reference": {
		label: "Repeat an ID with no second reference",
		reported: [alder, alder],
		secondExpected: null,
	},
	missing: { label: "Omit the second ID", reported: [alder, undefined] },
	unknown: { label: "Use an unknown ID", reported: [alder, "number_unknown"] },
	ambiguous: {
		label: "Give an ID two account mappings",
		registry: { ...registry, [clover]: [account, "account_other_demo"] },
	},
	incomplete: {
		label: "Leave an ID mapping incomplete",
		registry: { ...registry, [clover]: [] },
	},
};

function creditRows([first, second]: NonNullable<Scenario["reported"]>) {
	return [first, second].map((id, index) => ({
		bank_account_id: account,
		account_number_id: id,
		currency: "USD",
		transaction_id: index === 0 ? "credit_one" : "credit_two",
		transaction_type: "ach.incoming_transfer.settled",
		effective_at_utc:
			index === 0 ? "2026-03-08T12:00:00Z" : "2026-03-08T13:00:00Z",
		available_amount: 3000,
		available_balance: 3000 * (index + 1),
		pending_amount: 0,
		pending_balance: 0,
		locked_amount: 0,
		locked_balance: 0,
		holding_amount: 0,
		holding_balance: 0,
	}));
}

function belongsToAccount(id: string | undefined, mappings: Registry) {
	const linked = id && mappings[id];
	return linked && linked.length === 1 && linked[0] === account;
}

function checkCredits(scenario: Scenario) {
	const rows = creditRows(scenario.reported ?? [alder, clover]);
	const expected: Record<string, string | undefined> = {
		...reference,
		credit_two:
			scenario.secondExpected === null
				? undefined
				: (scenario.secondExpected ?? reference.credit_two),
	};
	const mappings = scenario.registry ?? registry;
	const credits = rows.map((row) => {
		const reportedId = row.account_number_id;
		const expectedId = expected[row.transaction_id];
		const verified =
			belongsToAccount(reportedId, mappings) &&
			belongsToAccount(expectedId, mappings);
		return {
			transactionId: row.transaction_id,
			reportedId,
			expectedId,
			finding: verified
				? reportedId === expectedId
					? "Match"
					: "Conflict"
				: "Unverified",
		};
	});
	const totals = auditDailyCompleteness({
		...scope,
		report: JSON.stringify(rows),
		summary: dailySummary,
	});
	return { credits, totals };
}

export function ReceivingNumberDemo() {
	const [scenario, setScenario] = useState("correct");
	const { credits, totals } = checkCredits(scenarios[scenario] ?? correct);
	return (
		<section
			className="column-evidence"
			id="receiving-number-demo"
			aria-labelledby="receiving-number-title"
		>
			<h3 id="receiving-number-title">Check receiving number attribution</h3>
			<p>
				Two synthetic $30 credits share one bank account. Each reported ID is
				checked against a separate transaction reference and number registry.
			</p>
			<label>
				Receiving number scenario{" "}
				<select
					value={scenario}
					onChange={(event) => setScenario(event.target.value)}
					style={{ maxWidth: "100%" }}
				>
					{Object.entries(scenarios).map(([key, value]) => (
						<option key={key} value={key}>
							{value.label}
						</option>
					))}
				</select>
			</label>
			<p>
				<output>
					{totals.status === "consistent"
						? `All ${totals.checks.length} daily totals agree`
						: "Daily totals do not agree"}
				</output>
			</p>
			<ul>
				{credits.map(({ transactionId, reportedId, expectedId, finding }) => (
					<li key={transactionId}>
						{transactionId} · Reported {reportedId ?? "missing"} · Expected{" "}
						{expectedId ?? "unavailable"} · <strong>{finding}</strong>
					</li>
				))}
			</ul>
			<p>
				A receiving ID may be shared across credits. Attribution alone cannot
				establish funding ownership or authorize a payout.
			</p>
		</section>
	);
}
