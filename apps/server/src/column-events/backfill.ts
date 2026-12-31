import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { assertSandboxKey, fetchWithRateLimitRetry } from "../providers/column";
import { eventSchema, ingestColumnEvent } from "./inbox";

const pageSchema = z.object({
	events: z.array(eventSchema).max(100),
	has_more: z.boolean(),
});
const timestamp = z
	.string()
	.regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/)
	.refine((value) => Number.isFinite(Date.parse(value)));
const inputSchema = z.object({
	transferId: z.string().min(1).max(160),
	from: timestamp,
	to: timestamp,
});
const fingerprint = (key: string) =>
	createHash("sha256").update(key).digest("hex");

export async function startColumnBackfill(
	pool: Pool,
	input: unknown,
	apiKey: string,
) {
	assertSandboxKey(apiKey);
	const parsed = inputSchema.parse(input);
	if (Date.parse(parsed.from) > Date.parse(parsed.to))
		throw new Error("Backfill time range is invalid.");
	const known = await pool.query(
		"SELECT id FROM payout_attempts WHERE provider_transfer_id = $1 AND provider_mode = 'column' AND provider_request IS NOT NULL AND provider_key_fingerprint=$2",
		[parsed.transferId, fingerprint(apiKey)],
	);
	if (!known.rowCount)
		throw new Error(
			"A known Column payout with matching sandbox credential and immutable request is required.",
		);
	const id = randomUUID();
	await pool.query(
		"INSERT INTO column_backfill_runs (id, transfer_id, created_from, created_to, key_fingerprint) VALUES ($1, $2, $3, $4, $5)",
		[id, parsed.transferId, parsed.from, parsed.to, fingerprint(apiKey)],
	);
	return { id };
}

export async function getColumnBackfill(
	pool: Pool,
	id: string,
	apiKey: string,
) {
	assertSandboxKey(apiKey);
	if (!z.string().uuid().safeParse(id).success)
		throw new Error("Invalid backfill ID.");
	const run = await pool.query<{ transferId: string }>(
		`SELECT id, transfer_id AS "transferId", created_from AS "from", created_to AS "to",
	 cursor, complete, pages, event_count AS "eventCount" FROM column_backfill_runs WHERE id=$1 AND key_fingerprint=$2`,
		[id, fingerprint(apiKey)],
	);
	const row = run.rows[0];
	if (!row) throw new Error("Backfill not found for this sandbox key.");
	const events = await pool.query(
		`SELECT event_id AS id, event_type AS type, created_at AS "createdAt", source, disposition, reason, disputed,
		 payload #>> '{data,notification_of_changes,change_code}' AS "nocChangeCode",
		 jsonb_path_query_array(payload, '$.data.return_details[*].return_code') AS "returnCodes"
	 FROM column_event_inbox WHERE transfer_id=$1 AND key_fingerprint=$2 ORDER BY created_at DESC, event_id DESC LIMIT 100`,
		[row.transferId, fingerprint(apiKey)],
	);
	return {
		...row,
		events: events.rows,
		eventListLimited: events.rowCount === 100,
	};
}

interface Run {
	id: string;
	transfer_id: string;
	created_from: Date;
	created_to: Date;
	cursor: string | null;
	key_fingerprint: string;
	pages: number;
	event_count: number;
}

export async function advanceColumnBackfill(
	pool: Pool,
	id: string,
	apiKey: string,
	fetcher: typeof fetch = fetch,
) {
	assertSandboxKey(apiKey);
	if (!z.string().uuid().safeParse(id).success)
		throw new Error("Invalid backfill ID.");
	const lease = randomUUID();
	const claim = await pool.query<Run>(
		`UPDATE column_backfill_runs SET lease_id = $2, lease_until = now() + interval '2 minutes'
	 WHERE id = $1 AND complete = false AND key_fingerprint = $3 AND (lease_until IS NULL OR lease_until < now())
	 RETURNING id, transfer_id, created_from, created_to, cursor, key_fingerprint, pages, event_count`,
		[id, lease, fingerprint(apiKey)],
	);
	const run = claim.rows[0];
	if (!run)
		throw new Error(
			"Backfill is complete, busy, missing, or belongs to another sandbox key.",
		);
	try {
		const params = new URLSearchParams({
			limit: "100",
			"created.gte": run.created_from.toISOString(),
			"created.lte": run.created_to.toISOString(),
			object_ids: run.transfer_id,
		});
		if (run.cursor) params.set("starting_after", run.cursor);
		const response = await fetchWithRateLimitRetry(
			fetcher,
			`https://api.column.com/events?${params}`,
			{
				method: "GET",
				headers: {
					Authorization: `Basic ${Buffer.from(`:${apiKey}`).toString("base64")}`,
				},
				signal: AbortSignal.timeout(15000),
			},
		);
		if (!response.ok)
			throw new Error(`Column event backfill failed (${response.status}).`);
		const page = pageSchema.parse(await response.json());
		const next = validateBackfillPage(run, page);
		for (const event of page.events) {
			const result = await ingestColumnEvent(
				pool,
				Buffer.from(JSON.stringify(event)),
				"backfill",
				apiKey,
			);
			if (result.conflict)
				throw new Error("Conflicting event copies require manual review.");
		}
		await saveBackfillPage(pool, { id, lease, run, page, next });
		return {
			complete: !page.has_more,
			pages: run.pages + 1,
			eventCount: run.event_count + page.events.length,
		};
	} catch (error) {
		await pool.query(
			"UPDATE column_backfill_runs SET lease_id=NULL, lease_until=NULL WHERE id=$1 AND lease_id=$2",
			[id, lease],
		);
		throw error;
	}
}

function validateBackfillPage(
	run: Run,
	page: z.infer<typeof pageSchema>,
): string | undefined {
	const ids = new Set<string>();
	for (const event of page.events) {
		if (
			event.data.id !== run.transfer_id ||
			Date.parse(event.created_at) < run.created_from.getTime() ||
			Date.parse(event.created_at) > run.created_to.getTime() ||
			ids.has(event.id)
		)
			throw new Error("Column returned inconsistent backfill evidence.");
		ids.add(event.id);
	}
	const next = page.events.at(-1)?.id;
	if (page.has_more && (!next || next === run.cursor))
		throw new Error("Column backfill cursor did not advance.");
	return next;
}

async function saveBackfillPage(
	pool: Pool,
	progress: {
		id: string;
		lease: string;
		run: Run;
		page: z.infer<typeof pageSchema>;
		next: string | undefined;
	},
): Promise<void> {
	const { id, lease, run, page, next } = progress;
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const active = await client.query(
			"SELECT id FROM column_backfill_runs WHERE id=$1 AND lease_id=$2 AND lease_until > now() FOR UPDATE",
			[id, lease],
		);
		if (!active.rowCount)
			throw new Error("Backfill lease expired; retry this page.");
		if (page.has_more && next) {
			const cursor = await client.query(
				"INSERT INTO column_backfill_cursors (run_id, cursor) VALUES ($1, $2) ON CONFLICT DO NOTHING",
				[id, next],
			);
			if (!cursor.rowCount)
				throw new Error("Column backfill cursor repeated; review manually.");
		}
		await client.query(
			"UPDATE column_backfill_runs SET cursor=$3, complete=$4, pages=pages+1, event_count=event_count+$5, lease_id=NULL, lease_until=NULL WHERE id=$1 AND lease_id=$2",
			[id, lease, next ?? run.cursor, !page.has_more, page.events.length],
		);
		await client.query("COMMIT");
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	} finally {
		client.release();
	}
}
