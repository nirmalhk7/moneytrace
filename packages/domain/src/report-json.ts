// JSON.parse can round a fractional token to a safe-looking integer. Inspect
// the original token so both uploaded files and API requests reject that loss.
export function parseReportJson(text: string): unknown {
	try {
		return JSON.parse(
			text,
			(key: string, value: unknown, context?: { source?: string }) => {
				if (key === "available_amount" && typeof value === "number") {
					if (!context?.source)
						throw new Error(
							"Use quoted integer cents when numeric report amounts cannot be verified.",
						);
					if (!Number.isSafeInteger(value) || !isIntegerToken(context.source))
						throw new Error(
							"Column available_amount must be an exact integer in cents.",
						);
				}
				return value;
			},
		);
	} catch (error) {
		if (error instanceof SyntaxError)
			throw new Error("Column report is not valid JSON.");
		throw error;
	}
}

function isIntegerToken(source: string): boolean {
	const parts = /^-?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(source);
	if (!parts) return false;
	const fraction = parts[2] ?? "";
	const decimalPlaces = fraction.length - Number(parts[3] ?? 0);
	// Check the fractional digits without expanding potentially huge exponents.
	return (
		decimalPlaces <= 0 ||
		!/[1-9]/.test((parts[1] + fraction).slice(-decimalPlaces))
	);
}

export function isReportTimestamp(value: string): boolean {
	if (
		!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(
			value,
		)
	)
		return false;
	const date = value.slice(0, 10);
	const midnight = new Date(`${date}T00:00:00Z`);
	return (
		!date.startsWith("0000") &&
		Number.isFinite(Date.parse(value)) &&
		Number.isFinite(midnight.valueOf()) &&
		midnight.toISOString().slice(0, 10) === date
	);
}
