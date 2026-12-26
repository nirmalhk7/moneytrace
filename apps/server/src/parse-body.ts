import type { z } from "zod";

export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
	const parsed = schema.safeParse(body);
	if (!parsed.success) {
		throw new Error(parsed.error.issues[0]?.message ?? "Request is invalid.");
	}
	return parsed.data;
}
