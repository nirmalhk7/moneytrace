export interface CreateAchTransferInput {
	apiKey: string;
	bankAccountId: string;
	counterpartyId: string;
	amount: bigint;
	description: string;
	idempotencyKey: string;
}

export type ColumnAchTransferRequest = Omit<CreateAchTransferInput, "apiKey">;

export interface ColumnTransfer {
	id: string;
	status: string;
	returnCode?: string | null;
	returnEvidenceConflicting?: boolean;
	bankAccountId?: string;
	amount?: number;
	direction?: string;
	currencyCode?: string;
}

export class ColumnApiError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
	}
}

export function assertSandboxKey(key: unknown): asserts key is string {
	if (typeof key !== "string" || !/^test_[A-Za-z0-9_]+$/.test(key)) {
		throw new Error(
			"Only a well-formed Column sandbox test_ API key is allowed.",
		);
	}
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTransfer(payload: unknown): ColumnTransfer {
	if (!isObject(payload)) {
		throw new Error("Column returned an invalid ACH transfer response.");
	}
	const id = payload.id;
	const status = payload.status;
	if (typeof id !== "string" || typeof status !== "string") {
		throw new Error("Column returned an invalid ACH transfer response.");
	}
	const details = Array.isArray(payload.return_details)
		? payload.return_details
		: [];
	const codes = [
		...new Set(
			details.flatMap((detail: unknown) =>
				isObject(detail) &&
				typeof detail.return_code === "string" &&
				detail.return_code.trim()
					? [detail.return_code]
					: [],
			),
		),
	];
	return {
		id,
		status,
		...(codes.length === 1 ? { returnCode: codes[0] } : {}),
		...(codes.length > 1 ? { returnEvidenceConflicting: true } : {}),
		...(typeof payload.bank_account_id === "string"
			? { bankAccountId: payload.bank_account_id }
			: {}),
		...(typeof payload.amount === "number" &&
		Number.isSafeInteger(payload.amount)
			? { amount: payload.amount }
			: {}),
		...(typeof payload.type === "string"
			? { direction: payload.type.toLowerCase() }
			: {}),
		...(typeof payload.currency_code === "string"
			? { currencyCode: payload.currency_code }
			: {}),
	};
}

function parseColumnError(payload: unknown, fallback: string): string {
	if (!isObject(payload)) return fallback;
	const message =
		typeof payload.message === "string"
			? payload.message
			: typeof payload.error === "string"
				? payload.error
				: fallback;
	const code = typeof payload.code === "string" ? ` [${payload.code}]` : "";
	const reason =
		isObject(payload.details) && typeof payload.details.reason === "string"
			? ` ${payload.details.reason}`
			: "";
	return `${message}${code}${reason}`;
}

export async function fetchWithRateLimitRetry(
	fetcher: typeof fetch,
	url: string,
	init: RequestInit,
): Promise<Response> {
	for (let retry = 0; ; retry += 1) {
		const response = await fetcher(url, init);
		// A write must return to the payout state machine before any retry so
		// current review evidence and obligation eligibility are checked again.
		if (response.status !== 429 || retry === 5 || init.method !== "GET")
			return response;
		await response.body?.cancel();
		// Positive jitter avoids retrying before Column's recommended base delay.
		const base = Math.min(30_000, 1_000 * 2 ** retry);
		const delay = Math.min(30_000, base + Math.random() * base);
		await new Promise((resolve) => setTimeout(resolve, delay));
	}
}

export async function createAchTransfer(
	input: CreateAchTransferInput,
	fetcher: typeof fetch = fetch,
): Promise<ColumnTransfer> {
	assertSandboxKey(input.apiKey);
	const body = new URLSearchParams({
		bank_account_id: input.bankAccountId,
		counterparty_id: input.counterpartyId,
		amount: input.amount.toString(),
		currency_code: "USD",
		description: input.description,
		type: "CREDIT",
		entry_class_code: "CCD",
	});
	const response = await fetchWithRateLimitRetry(
		fetcher,
		"https://api.column.com/transfers/ach",
		{
			method: "POST",
			headers: {
				Authorization: `Basic ${Buffer.from(`:${input.apiKey}`).toString("base64")}`,
				"Content-Type": "application/x-www-form-urlencoded",
				"Idempotency-Key": input.idempotencyKey,
			},
			body,
		},
	);
	const payload: unknown = await response.json();

	if (!response.ok) {
		throw new ColumnApiError(
			parseColumnError(
				payload,
				`Column rejected the ACH transfer (${response.status}).`,
			),
			response.status,
		);
	}

	return parseTransfer(payload);
}

export async function getAchTransfer(
	apiKey: string,
	transferId: string,
	fetcher: typeof fetch = fetch,
): Promise<ColumnTransfer> {
	assertSandboxKey(apiKey);
	const response = await fetchWithRateLimitRetry(
		fetcher,
		`https://api.column.com/transfers/ach/${encodeURIComponent(transferId)}`,
		{
			method: "GET",
			headers: {
				Authorization: `Basic ${Buffer.from(`:${apiKey}`).toString("base64")}`,
			},
		},
	);
	const payload: unknown = await response.json();

	if (!response.ok) {
		throw new ColumnApiError(
			parseColumnError(
				payload,
				`Column rejected the transfer lookup (${response.status}).`,
			),
			response.status,
		);
	}

	return parseTransfer(payload);
}
