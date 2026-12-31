import { z } from "zod";

// Strip unneeded provider fields before persistence and again on readback.
const returns = z.object({
	id: z.string().optional(),
	ach_transfer_id: z.string().optional(),
	created_at: z.string().optional(),
	status: z.string().optional(),
	details: z.array(z.object({ return_code: z.string().optional() })).optional(),
});
const deliveries = z.object({
	id: z.string().optional(),
	status: z.string().optional(),
	scheduled_at: z.string().optional(),
	event: z.object({ id: z.string() }).optional(),
});

export function safeEvidence(value: unknown, kind: "returns" | "deliveries") {
	return (kind === "returns" ? returns : deliveries).parse(value);
}
