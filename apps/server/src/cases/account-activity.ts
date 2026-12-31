import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

export const activityFixture = z.enum([
	"debit-only",
	"wrong-account-return",
	"late-return",
	"partial-pages",
	"rolled-up",
	"amount-conflict",
]);

type Fixture = z.infer<typeof activityFixture>;
type Expectation = {
	bankAccountId: string;
	currency: string;
	amountMinor: string;
	transferId: string;
};

type Posting = {
	id: string;
	bankAccountId: string;
	currency: string;
	amountMinor: string;
	runningBalanceMinor: string;
	postedAt: string;
	transactionId: string;
	kind: "debit" | "return" | "batch";
};

type ActivityInput = {
	expected: Expectation;
	window: { from: string; to: string };
	pagesExhausted: boolean;
	pages: Posting[][];
};

export function syntheticActivity(
	fixture: Fixture,
	expected: Expectation,
): ActivityInput {
	const debit: Posting = {
		id: "lent_synthetic_debit",
		bankAccountId: expected.bankAccountId,
		currency: "USD",
		amountMinor: fixture === "amount-conflict" ? "-8999" : "-9000",
		runningBalanceMinor: fixture === "amount-conflict" ? "91001" : "91000",
		postedAt: "2026-01-02T11:00:00Z",
		transactionId: expected.transferId,
		kind: "debit",
	};
	const otherAccount = {
		...debit,
		id: "lent_synthetic_other_account",
		bankAccountId: `${expected.bankAccountId}-other`,
		amountMinor: "-9000",
	};
	const returned: Posting = {
		...debit,
		id: "lent_synthetic_return",
		amountMinor: "9000",
		runningBalanceMinor: "100000",
		postedAt: "2026-01-03T11:00:00Z",
		kind: "return",
	};
	const batch: Posting = {
		...debit,
		id: "lent_synthetic_batch",
		transactionId: "tbat_synthetic_batch",
		kind: "batch",
	};
	const posting = fixture === "rolled-up" ? batch : debit;
	const wrongReturn = {
		...returned,
		id: "lent_synthetic_other_return",
		bankAccountId: otherAccount.bankAccountId,
	};
	let pages: Posting[][] = [[posting, otherAccount]];
	if (fixture === "late-return") pages.unshift([returned, posting]);
	if (fixture === "wrong-account-return")
		pages = [[wrongReturn], [wrongReturn, debit]];
	return {
		expected,
		window: { from: "2026-01-01T00:00:00Z", to: "2026-01-04T00:00:00Z" },
		pagesExhausted: fixture !== "partial-pages",
		pages,
	};
}

function scopeFinding(posting: Posting, { expected, window }: ActivityInput) {
	if (posting.bankAccountId !== expected.bankAccountId)
		return "different-account";
	if (posting.currency !== expected.currency) return "different-currency";
	if (posting.postedAt < window.from || posting.postedAt >= window.to)
		return "outside-window";
}

function classify(posting: Posting, input: ActivityInput) {
	const outsideScope = scopeFinding(posting, input);
	if (outsideScope) return outsideScope;
	const { expected } = input;
	if (posting.kind === "batch") return "rolled-up";
	if (posting.transactionId !== expected.transferId)
		return "different-transfer";
	const expectedAmount =
		posting.kind === "debit"
			? `-${expected.amountMinor}`
			: expected.amountMinor;
	return posting.amountMinor === expectedAmount
		? "consistent"
		: "amount-conflict";
}

// Version 1 consumes the saved fixture pages and never uses running balance as funding.
export function reviewActivity(input: ActivityInput) {
	const seen = new Map<string, Posting>();
	const postings = [];
	let duplicateCount = 0;
	for (const posting of input.pages.flat()) {
		const previous = seen.get(posting.id);
		if (isDeepStrictEqual(previous, posting)) {
			duplicateCount++;
			continue;
		}
		seen.set(posting.id, posting);
		postings.push({
			posting,
			finding: previous ? "conflicting-activity-id" : classify(posting, input),
		});
	}
	const debit = postings.filter(
		(row) => row.finding === "consistent" && row.posting.kind === "debit",
	);
	const returns = postings.filter(
		(row) => row.finding === "consistent" && row.posting.kind === "return",
	);
	const ambiguous = postings.some(({ finding }) =>
		["rolled-up", "amount-conflict", "conflicting-activity-id"].includes(
			finding,
		),
	);
	const reason = summarizeActivity(
		input.pagesExhausted,
		ambiguous,
		debit,
		returns,
	);
	return { postings, duplicateCount, reason };
}

function summarizeActivity(
	pagesExhausted: boolean,
	ambiguous: boolean,
	debit: { posting: Posting }[],
	returns: { posting: Posting }[],
) {
	if (!pagesExhausted) return "partial-pages";
	if (ambiguous || debit.length > 1 || returns.length > 1)
		return "ambiguous-postings";
	const [debitRow] = debit;
	const [returnRow] = returns;
	if (!debitRow) return "debit-missing";
	if (!returnRow) return "awaiting-return";
	return returnRow.posting.postedAt > debitRow.posting.postedAt
		? "debit-and-return-observed"
		: "ambiguous-postings";
}
