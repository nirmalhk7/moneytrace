import { isReportTimestamp, parseReportJson } from "@money-trace/domain";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { parseBody } from "../parse-body";
import { importSettlementReport } from "./store";

const reportIdentifier = z
	.string()
	.max(160)
	.refine(
		(value) => value.trim().length > 0,
		"Column report identifiers and types must not be blank.",
	);

const reportAmountSchema = z.union([
	z.string().regex(/^-?\d+$/),
	z
		.number()
		.int()
		.refine(Number.isSafeInteger, "Column amount must be an exact integer.")
		.transform(String),
]);

const settlementReportSchema = z.object({
	reportId: z.string().trim().min(1).max(160),
	rows: z
		.array(
			z.object({
				effective_at: z
					.string()
					.refine(
						isReportTimestamp,
						"Column effective_at must be a valid timestamp with an offset.",
					),
				bank_account_id: reportIdentifier,
				transaction_id: reportIdentifier,
				transaction_type: reportIdentifier,
				currency: z.literal("USD"),
				available_amount: reportAmountSchema,
			}),
		)
		.min(1),
});

export function registerReportImport(app: FastifyInstance, pool: Pool) {
	app.register(async (scope) => {
		// Keep Fastify's normal JSON safeguards. Only this import also inspects
		// the original numeric tokens, before the normal report schema runs.
		const parseDefault = scope.getDefaultJsonParser("error", "error");
		scope.removeContentTypeParser("application/json");
		scope.addContentTypeParser<string>(
			"application/json",
			{ parseAs: "string" },
			(request, raw, done) => {
				parseDefault(request, raw, (error) => {
					if (error) return done(error);
					try {
						done(null, parseReportJson(raw));
					} catch (cause) {
						done(
							cause instanceof Error
								? cause
								: new Error("Invalid Column report."),
						);
					}
				});
			},
		);

		scope.post("/api/reconciliation/reports", async (request, reply) => {
			const body = parseBody(settlementReportSchema, request.body);
			const importedRows = await importSettlementReport(
				pool,
				body.reportId,
				body.rows,
			);
			return reply
				.status(importedRows > 0 ? 201 : 200)
				.send({ reportId: body.reportId, importedRows });
		});
	});
}
