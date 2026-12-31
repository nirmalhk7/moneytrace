import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { parseBody } from "../parse-body";
import {
	activityFixture,
	reviewActivity,
	syntheticActivity,
} from "./account-activity";

const caseKey = {
	source: z.string().trim().min(1).max(100),
	externalId: z.string().trim().min(1).max(160),
};
const linkSchema = z.object({
	...caseKey,
	reportId: z.string().trim().min(1).max(160),
	rowNumber: z.number().int().positive(),
});
const revisionSchema = z
	.string()
	.regex(/^[1-9]\d{0,18}$/)
	.refine((id) => id.length < 19 || id <= "9223372036854775807");
const activitySchema = z.object({
	...caseKey,
	source: z.literal("synthetic"),
	fixture: activityFixture,
});
const dispositionSchema = z.object({
	...caseKey,
	decision: z.enum(["wait", "escalate"]),
	activityRevisionId: revisionSchema.optional(),
	note: z.string().trim().min(1).max(500),
});

export function registerCaseEvidenceRoutes(app: FastifyInstance, pool: Pool) {
	registerEvidenceLinkRoute(app, pool);
	registerActivityReviewRoute(app, pool);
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

function registerActivityReviewRoute(app: FastifyInstance, pool: Pool) {
	app.post("/api/exception-cases/activity", async (request, reply) => {
		const data = parseBody(activitySchema, request.body);
		const key = [data.source, data.externalId];
		const {
			rows: [obligation],
		} = await pool.query<{
			bankAccountId: string;
			amountMinor: string;
			currency: string;
		}>(
			`SELECT bank_account_id AS "bankAccountId", amount_minor::text AS "amountMinor", currency
			 FROM external_obligations WHERE source=$1 AND external_id=$2`,
			key,
		);
		if (!obligation)
			return reply.code(404).send({ error: "Obligation not found." });
		const input = syntheticActivity(data.fixture, {
			...obligation,
			transferId: "acht_synthetic_case_review",
		});
		const snapshot = { version: 1, input, result: reviewActivity(input) };
		const fixture = `v1:${data.fixture}`;
		const inserted = await pool.query(
			`INSERT INTO case_activity_reviews (source, external_id, fixture, snapshot)
			 VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING
			 RETURNING id::text AS "revisionId"`,
			[...key, fixture, snapshot],
		);
		if (inserted.rowCount) return reply.code(201).send(inserted.rows[0]);
		const existing = await pool.query(
			`SELECT id::text AS "revisionId" FROM case_activity_reviews
			 WHERE source=$1 AND external_id=$2 AND fixture=$3`,
			[...key, fixture],
		);
		return existing.rows[0];
	});
}

function registerDispositionRoute(app: FastifyInstance, pool: Pool) {
	app.post("/api/exception-cases/dispositions", async (request, reply) => {
		const input = parseBody(dispositionSchema, request.body);
		const parameters = [
			input.source,
			input.externalId,
			input.decision,
			input.note,
			input.activityRevisionId ?? null,
		];
		const result = await pool.query(
			`INSERT INTO case_dispositions (source, external_id, decision, note, activity_revision_id)
			 SELECT $1,$2,$3,$4,$5::bigint
			 WHERE EXISTS (SELECT 1 FROM external_obligations WHERE source=$1 AND external_id=$2)
			   AND ($5::bigint IS NULL OR EXISTS (
			     SELECT 1 FROM case_activity_reviews WHERE source=$1 AND external_id=$2 AND id=$5::bigint
			   ))
			   AND NOT EXISTS (
			     SELECT 1 FROM case_dispositions WHERE source=$1 AND external_id=$2
			       AND decision=$3 AND note=$4 AND activity_revision_id IS NOT DISTINCT FROM $5::bigint
			   )
			 ON CONFLICT DO NOTHING RETURNING id`,
			parameters,
		);
		if (result.rowCount) return reply.code(201).send({ recorded: true });
		const existing = await pool.query(
			`SELECT 1 FROM case_dispositions WHERE source=$1 AND external_id=$2
			   AND decision=$3 AND note=$4 AND activity_revision_id IS NOT DISTINCT FROM $5::bigint`,
			parameters,
		);
		if (existing.rowCount) return { recorded: false };
		return reply
			.code(404)
			.send({ error: "Obligation or activity revision not found." });
	});
}

function registerCaseExportRoute(app: FastifyInstance, pool: Pool) {
	app.get<{ Querystring: { source?: string; externalId?: string } }>(
		"/api/exception-cases/export",
		async (request, reply) => {
			const input = parseBody(z.object(caseKey), request.query);
			const snapshot = await exportCase(pool, [input.source, input.externalId]);
			if (!snapshot)
				return reply.code(404).send({ error: "Obligation not found." });
			return snapshot;
		},
	);
}

async function exportCase(pool: Pool, key: string[]) {
	const client = await pool.connect();
	let discard = false;
	try {
		await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
		const snapshot = await readCase(client, key);
		await client.query("COMMIT");
		return snapshot;
	} catch (error) {
		try {
			await client.query("ROLLBACK");
		} catch {
			discard = true;
		}
		throw error;
	} finally {
		client.release(discard);
	}
}

async function readCase(client: PoolClient, key: string[]) {
	const obligation = await client.query(
		`SELECT source, external_id AS "externalId", bank_account_id AS "bankAccountId",
				 beneficiary_reference AS "beneficiaryReference", amount_minor::text AS "amountMinor", currency
				 FROM external_obligations WHERE source=$1 AND external_id=$2`,
		key,
	);
	const row = obligation.rows[0];
	if (!row) return null;
	const evidence = await client.query(
		`SELECT l.report_id AS "reportId", l.row_number AS "rowNumber",
				 l.snapshot->>'bank_account_id' AS "bankAccountId", l.snapshot->>'transfer_id' AS "transferId",
				 l.snapshot->>'transaction_type' AS "transactionType", l.snapshot->>'amount_minor' AS "amountMinor",
				 l.snapshot->>'effective_at' AS "effectiveAt", l.snapshot->'payload' AS payload,
				 (l.snapshot->>'bank_account_id' = o.bank_account_id) AS "accountMatches",
				 count(other.source)::int AS "otherCaseCount",
				 COALESCE(
				   jsonb_agg(jsonb_build_object('source', other.source, 'externalId', other.external_id)
				     ORDER BY other.source COLLATE "C", other.external_id COLLATE "C")
				     FILTER (WHERE other.source IS NOT NULL),
				   '[]'::jsonb
				 ) AS "otherCases"
				 FROM case_evidence_links l
				 JOIN external_obligations o ON o.source=l.source AND o.external_id=l.external_id
				 LEFT JOIN case_evidence_links other ON other.report_id=l.report_id AND other.row_number=l.row_number
				   AND (other.source, other.external_id) <> (l.source, l.external_id)
				 WHERE l.source=$1 AND l.external_id=$2
				 GROUP BY l.source, l.external_id, l.report_id, l.row_number, o.bank_account_id
				 ORDER BY l.report_id, l.row_number`,
		key,
	);
	const dispositions = await client.query(
		`SELECT decision, note, created_at AS "createdAt", activity_revision_id::text AS "activityRevisionId"
				 FROM case_dispositions WHERE source=$1 AND external_id=$2 ORDER BY id`,
		key,
	);
	const activity = await client.query(
		`SELECT id::text AS "revisionId", fixture, snapshot FROM case_activity_reviews
				 WHERE source=$1 AND external_id=$2 ORDER BY id`,
		key,
	);
	return {
		version: 2,
		obligation: row,
		status: "unresolved",
		payoutAuthorized: false,
		reason:
			"Evidence links are operator supplied. Funding, attempt, and ledger account scope are unverified.",
		evidence: evidence.rows,
		dispositions: dispositions.rows,
		activity: activity.rows,
	};
}
