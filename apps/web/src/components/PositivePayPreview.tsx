import { useState } from "react";
import { formatUsd } from "../lib/money";

type Target = { account: string; companyId: string };
type Transfer = Target & { direction: "debit" | "credit"; cents: number };
type Rule = Target &
	({ condition: "exact" | "ceiling"; cents: number } | { condition: "any" });
type Scenario = { label: string; transfer: Transfer; rules: readonly Rule[] };

const supplier = { account: "Operations demo", companyId: "MAPLE_DEMO" };
const debit = { ...supplier, direction: "debit", cents: 3000 } as const;
const ceiling = { ...supplier, condition: "ceiling", cents: 3000 } as const;
const exact = { ...supplier, condition: "exact", cents: 3000 } as const;
const unrestricted = { ...supplier, condition: "any" } as const;
const aboveCeiling = { ...debit, cents: 3001 };
const otherAccount = { ...debit, account: "Reserve demo" };
const initial: Scenario = {
	label: "$30 debit with a $30 ceiling",
	transfer: debit,
	rules: [ceiling],
};

const scenarios: Record<string, Scenario> = {
	"ceiling-match": initial,
	"ceiling-over": {
		label: "$30.01 debit with a $30 ceiling",
		transfer: aboveCeiling,
		rules: [ceiling],
	},
	"wrong-company": {
		label: "Debit from a different company",
		transfer: { ...debit, companyId: "CEDAR_DEMO" },
		rules: [ceiling],
	},
	"no-rules": {
		label: "Debit to an account with no rules",
		transfer: otherAccount,
		rules: [ceiling],
	},
	credit: {
		label: "Incoming credit",
		transfer: { ...aboveCeiling, direction: "credit", companyId: "CEDAR_DEMO" },
		rules: [ceiling],
	},
	"exact-match": {
		label: "$30 debit with an exact $30 rule",
		transfer: debit,
		rules: [exact],
	},
	"exact-under": {
		label: "$29.99 debit with an exact $30 rule",
		transfer: { ...debit, cents: 2999 },
		rules: [exact],
	},
	"any-amount": {
		label: "$30.01 debit with no amount limit",
		transfer: aboveCeiling,
		rules: [unrestricted],
	},
	"other-account": {
		label: "Matching rule on another account",
		transfer: otherAccount,
		rules: [
			ceiling,
			{
				...unrestricted,
				account: otherAccount.account,
				companyId: "CEDAR_DEMO",
			},
		],
	},
};

function matchesAmount(rule: Rule, cents: number) {
	if (rule.condition === "any") return true;
	return rule.condition === "exact"
		? cents === rule.cents
		: cents <= rule.cents;
}

function preview({ transfer, rules }: Scenario) {
	if (transfer.direction === "credit")
		return "Outside evaluation: incoming credit";
	const accountRules = rules.filter(
		(rule) => rule.account === transfer.account,
	);
	if (accountRules.length === 0)
		return "Outside evaluation: no rules on this account";
	const matched = accountRules.some(
		(rule) =>
			rule.companyId === transfer.companyId &&
			matchesAmount(rule, transfer.cents),
	);
	return matched ? "Rule matched" : "Automatic return preview";
}

function describeAmount(rule: Rule) {
	if (rule.condition === "any") return "Any amount";
	return `${rule.condition === "exact" ? "Exactly" : "Up to"} ${formatUsd(rule.cents)}`;
}

export function PositivePayPreview() {
	const [selected, setSelected] = useState("ceiling-match");
	const scenario = scenarios[selected] ?? initial;
	const { transfer, rules } = scenario;
	return (
		<section id="positive-pay-preview" aria-labelledby="positive-pay-title">
			<h4 id="positive-pay-title">Synthetic ACH Positive Pay preview</h4>
			<p>
				Compare an incoming debit with the rules for its account and ACH Company
				ID. All accounts and company IDs are fictional.
			</p>
			<label>
				Positive Pay scenario{" "}
				<select
					value={selected}
					onChange={(event) => setSelected(event.target.value)}
					style={{ maxWidth: "100%" }}
				>
					{Object.entries(scenarios).map(([id, { label }]) => (
						<option key={id} value={id}>
							{label}
						</option>
					))}
				</select>
			</label>
			<p>
				Incoming {transfer.direction} · {formatUsd(transfer.cents)} ·{" "}
				{transfer.account} · {transfer.companyId}
			</p>
			<p>
				<output>{preview(scenario)}</output>
			</p>
			<details>
				<summary>Rules in this fixture</summary>
				<ul>
					{rules.map((rule) => (
						<li key={`${rule.account}:${rule.companyId}`}>
							{rule.account} · {rule.companyId} · {describeAmount(rule)}
						</li>
					))}
				</ul>
			</details>
			<p>
				A match clears this rule check only. The preview leaves the manual
				replay and its balance unchanged.
			</p>
		</section>
	);
}
