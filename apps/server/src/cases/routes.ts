import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { parseBody } from "../parse-body";

const obligationSchema = z.object({
	source: z.string().trim().min(1).max(100),
	externalId: z.string().trim().min(1).max(160),
	bankAccountId: z.string().trim().min(1).max(160),
	beneficiaryReference: z.string().trim().min(1).max(160),
	amountMinor: z.string().regex(/^[1-9]\d{0,17}$/),
	currency: z.literal("USD"),
});

export function registerExternalObligationRoutes(
	app: FastifyInstance,
	pool: Pool,
): void {
	app.post("/api/external-obligations", async (request, reply) => {
		const input = parseBody(obligationSchema, request.body);
		const result = await pool.query<{ inserted: boolean }>(
			`INSERT INTO external_obligations
			   (source, external_id, bank_account_id, beneficiary_reference, amount_minor, currency)
			 VALUES ($1, $2, $3, $4, $5::bigint, $6)
			 ON CONFLICT (source, external_id) DO NOTHING
			 RETURNING true AS inserted`,
			[
				input.source,
				input.externalId,
				input.bankAccountId,
				input.beneficiaryReference,
				input.amountMinor,
				input.currency,
			],
		);
		if (result.rowCount) return reply.code(201).send({ imported: true });
		const existing = await pool.query<{ matches: boolean }>(
			`SELECT bank_account_id = $3 AND beneficiary_reference = $4
			        AND amount_minor = $5::bigint AND currency = $6 AS matches
			 FROM external_obligations WHERE source = $1 AND external_id = $2`,
			[
				input.source,
				input.externalId,
				input.bankAccountId,
				input.beneficiaryReference,
				input.amountMinor,
				input.currency,
			],
		);
		if (!existing.rows[0]?.matches)
			return reply
				.code(409)
				.send({ error: "External obligation ID already has different data." });
		return { imported: false };
	});
	app.get("/api/external-obligations", async () => {
		const result = await pool.query(
			`SELECT source, external_id AS "externalId", bank_account_id AS "bankAccountId",
			        beneficiary_reference AS "beneficiaryReference", amount_minor::text AS "amountMinor",
			        currency, created_at AS "createdAt"
			 FROM external_obligations ORDER BY created_at DESC, source, external_id LIMIT 100`,
		);
		return { obligations: result.rows };
	});
}
