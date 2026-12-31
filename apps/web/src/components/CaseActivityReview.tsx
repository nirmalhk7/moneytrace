import type { FormEvent } from "react";
import { formatUsd } from "../lib/money";

export type ActivityRevision = {
	revisionId: string;
	snapshot: {
		result: {
			reason: string;
			duplicateCount: number;
			postings: {
				finding: string;
				posting: {
					id: string;
					bankAccountId: string;
					currency: string;
					postedAt: string;
					amountMinor: string;
					runningBalanceMinor: string;
					transactionId: string;
				};
			}[];
		};
	};
};

const reasons: Record<string, string> = {
	"partial-pages": "Activity pages incomplete",
	"ambiguous-postings": "Postings need review",
	"debit-missing": "Expected debit missing",
	"awaiting-return": "Waiting for return evidence",
	"debit-and-return-observed": "Debit and return observed",
};

export function CaseActivityReview({
	revisions,
	onSubmit,
}: {
	revisions: ActivityRevision[];
	onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
	return (
		<>
			<h4>Synthetic account activity</h4>
			<form onSubmit={onSubmit}>
				<label>
					Activity fixture
					<select name="fixture">
						<option value="debit-only">$90 debit</option>
						<option value="wrong-account-return">
							$90 debit with a return on another account
						</option>
						<option value="late-return">$90 debit and later return</option>
						<option value="partial-pages">Partial activity pages</option>
						<option value="rolled-up">Rolled-up batch</option>
						<option value="amount-conflict">Amount conflict</option>
					</select>
				</label>
				<button type="submit" className="button outline small">
					Review activity
				</button>
			</form>
			{revisions.map(({ revisionId, snapshot: { result } }) => (
				<details key={revisionId}>
					<summary>
						Revision {revisionId} · {reasons[result.reason] ?? result.reason}
					</summary>
					{result.duplicateCount > 0 && (
						<p>Duplicate postings skipped: {result.duplicateCount}</p>
					)}
					<ul>
						{result.postings.map(({ posting, finding }) => (
							<li key={`${posting.id}:${finding}`}>
								{posting.id} · {posting.bankAccountId} · {posting.transactionId}{" "}
								· {posting.postedAt} · {formatUsd(posting.amountMinor)}{" "}
								{posting.currency} · Running balance{" "}
								{formatUsd(posting.runningBalanceMinor)} ·{" "}
								{finding.replaceAll("-", " ")}
							</li>
						))}
					</ul>
				</details>
			))}
		</>
	);
}
