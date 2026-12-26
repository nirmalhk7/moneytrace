import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { parseBody } from "../parse-body";

const caseKey = {
	source: z.string().trim().min(1).max(100),
	externalId: z.string().trim().min(1).max(160),
};
const linkSchema = z.object({
	...caseKey,
	reportId: z.string().trim().min(1).max(160),
	rowNumber: z.number().int().positive(),
});
const dispositionSchema = z.object({
	...caseKey,
	decision: z.enum(["wait", "escalate"]),
	note: z.string().trim().min(1).max(500),
});

export function registerCaseEvidenceRoutes(app: FastifyInstance, pool: Pool) {
	registerEvidenceLinkRoute(app, pool);
	registerDispositionRoute(app, pool);
	registerCaseExportRoute(app, pool);
}

function registerEvidenceLinkRoute(app: FastifyInstance, pool: Pool) {
	app.post("/api/exception-cases/evidence", async (request, reply) => {
		const input = parseBody(linkSchema, request.body);
		const result = await pool.query(
			`INSERT INTO case_evidence_links (source, external_id, report_id, row_number, snapshot)
			 SELECT $1, $2, $3, $4, to_jsonb(sr)
			 FROM settlement_reports sr
			 WHERE sr.report_id=$3 AND sr.row_number=$4
			   AND EXISTS (SELECT 1 FROM external_obligations WHERE source=$1 AND external_id=$2)
			 ON CONFLICT DO NOTHING RETURNING report_id`,
			[input.source, input.externalId, input.reportId, input.rowNumber],
		);
		if (result.rowCount) return reply.code(201).send({ linked: true });
		const existing = await pool.query(
			`SELECT 1 FROM case_evidence_links
			 WHERE source=$1 AND external_id=$2 AND report_id=$3 AND row_number=$4`,
			[input.source, input.externalId, input.reportId, input.rowNumber],
		);
		if (existing.rowCount) return { linked: false };
		return reply
			.code(404)
			.send({ error: "Obligation or report row not found." });
	});
}

function registerDispositionRoute(app: FastifyInstance, pool: Pool) {
	app.post("/api/exception-cases/dispositions", async (request, reply) => {
		const input = parseBody(dispositionSchema, request.body);
		const result = await pool.query(
			`INSERT INTO case_dispositions (source, external_id, decision, note)
			 SELECT $1,$2,$3,$4
			 WHERE EXISTS (SELECT 1 FROM external_obligations WHERE source=$1 AND external_id=$2)
			 RETURNING id`,
			[input.source, input.externalId, input.decision, input.note],
		);
		if (!result.rowCount)
			return reply.code(404).send({ error: "Obligation not found." });
		return reply.code(201).send({ recorded: true });
	});
}

function registerCaseExportRoute(app: FastifyInstance, pool: Pool) {
	app.get<{ Querystring: { source?: string; externalId?: string } }>(
		"/api/exception-cases/export",
		async (request, reply) => {
			const input = parseBody(z.object(caseKey), request.query);
			const obligation = await pool.query(
				`SELECT source, external_id AS "externalId", bank_account_id AS "bankAccountId",
				 beneficiary_reference AS "beneficiaryReference", amount_minor::text AS "amountMinor", currency
				 FROM external_obligations WHERE source=$1 AND external_id=$2`,
				[input.source, input.externalId],
			);
			const row = obligation.rows[0];
			if (!row) return reply.code(404).send({ error: "Obligation not found." });
			const evidence = await pool.query(
				`SELECT l.report_id AS "reportId", l.row_number AS "rowNumber",
				 l.snapshot->>'bank_account_id' AS "bankAccountId", l.snapshot->>'transfer_id' AS "transferId",
				 l.snapshot->>'transaction_type' AS "transactionType", l.snapshot->>'amount_minor' AS "amountMinor",
				 l.snapshot->>'effective_at' AS "effectiveAt", l.snapshot->'payload' AS payload,
				 (l.snapshot->>'bank_account_id' = o.bank_account_id) AS "accountMatches"
				 FROM case_evidence_links l
				 JOIN external_obligations o ON o.source=l.source AND o.external_id=l.external_id
				 WHERE l.source=$1 AND l.external_id=$2 ORDER BY l.report_id, l.row_number`,
				[input.source, input.externalId],
			);
			const dispositions = await pool.query(
				`SELECT decision, note, created_at AS "createdAt"
				 FROM case_dispositions WHERE source=$1 AND external_id=$2 ORDER BY id`,
				[input.source, input.externalId],
			);
			return {
				version: 1,
				obligation: row,
				status: "unresolved",
				payoutAuthorized: false,
				reason:
					"Evidence links are operator supplied. Funding, attempt, and ledger account scope are unverified.",
				evidence: evidence.rows,
				dispositions: dispositions.rows,
			};
		},
	);
}
