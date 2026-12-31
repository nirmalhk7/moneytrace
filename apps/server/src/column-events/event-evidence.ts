export function matchesPayoutEvidence(
	data: Record<string, unknown>,
	expected: { bankAccountId: string; amount: string },
): boolean {
	if (data.bank_account_id !== expected.bankAccountId) return false;
	if (typeof data.amount !== "number" || !Number.isSafeInteger(data.amount))
		return false;
	if (String(data.amount) !== expected.amount) return false;
	if (typeof data.type !== "string" || data.type.toLowerCase() !== "credit")
		return false;
	return data.currency_code === "USD";
}

export function returnCodes(data: Record<string, unknown>): string[] {
	const details = Array.isArray(data.return_details) ? data.return_details : [];
	const codes = details.flatMap((item: unknown) => {
		if (typeof item !== "object" || item === null || !("return_code" in item))
			return [];
		const code = item.return_code;
		return typeof code === "string" && code ? [code] : [];
	});
	return [...new Set(codes)];
}

export function hasConflictingReturn(
	action: string,
	status: string,
	previous: string | null,
	code: string | undefined,
): boolean {
	if (action !== "returned" || status !== "returned") return false;
	return Boolean(previous && code && previous !== code);
}
