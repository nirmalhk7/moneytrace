import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { assertSandboxKey, fetchWithRateLimitRetry } from "../providers/column";

const timestamp = z.string().datetime({ offset: true });
const input = z.object({
	transferId: z.string().min(1).max(160),
	from: timestamp,
	to: timestamp,
});
const row = z
	.object({
		activity_line_item_id: z.string().min(1).max(160),
		amount: z.number().int().safe(),
		bank_account_id: z.string(),
		running_balance: z.number().int().safe(),
		settlement_date: timestamp,
		transaction_id: z.string().min(1),
		type: z.string().min(1),
	})
	.passthrough();
const pageSchema = z.object({
	activity_line_items: z.array(row).max(100),
	currency_code: z.literal("USD"),
	has_more: z.boolean(),
});
const fingerprint = (key: string) =>
	createHash("sha256").update(key).digest("hex");
type Run = {
	id: string;
	bank_account_id: string;
	transfer_id: string;
	window_from: Date;
	window_to: Date;
	cursor: string | null;
	last_time: Date | null;
	pages: number;
	row_count: number;
};
type Page = z.infer<typeof pageSchema>;
export async function startActivityRun(pool: Pool, raw: unknown, key: string) {
	assertSandboxKey(key);
	const data = input.parse(raw);
	const start = Date.parse(data.from);
	const end = Date.parse(data.to);
	if (start >= end || end - start > 31 * 24 * 60 * 60 * 1000)
		throw new Error("Activity window must be positive and at most 31 days.");
	const attempt = await pool.query<{ account: string }>(
		"SELECT provider_request->>'bankAccountId' AS account FROM payout_attempts WHERE provider_transfer_id=$1 AND provider_mode='column' AND provider_key_fingerprint=$2",
		[data.transferId, fingerprint(key)],
	);
	const account = attempt.rows[0]?.account;
	if (!account)
		throw new Error(
			"A known payout and matching sandbox credential are required.",
		);
	const id = randomUUID();
	await pool.query(
		"INSERT INTO column_activity_runs (id,bank_account_id,transfer_id,key_fingerprint,window_from,window_to) VALUES ($1,$2,$3,$4,$5,$6)",
		[id, account, data.transferId, fingerprint(key), data.from, data.to],
	);
	return { id };
}
async function readSnapshot(
	pool: Pool,
	id: string,
	key: string,
	limit: number,
) {
	assertSandboxKey(key);
	z.string().uuid().parse(id);
	const client = await pool.connect();
	try {
		await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
		const run = await client.query(
			`SELECT id,bank_account_id AS "bankAccountId",transfer_id AS "transferId",window_from AS "from",window_to AS "to",status,pages,row_count AS "rowCount",cursor FROM column_activity_runs WHERE id=$1 AND key_fingerprint=$2`,
			[id, fingerprint(key)],
		);
		if (!run.rowCount)
			throw new Error("Activity run not found for this sandbox key.");
		const rows = await client.query(
			"SELECT payload FROM column_activity_rows WHERE run_id=$1 ORDER BY page_number,page_position LIMIT $2",
			[id, limit],
		);
		await client.query("COMMIT");
		return { scope: run.rows[0], rows: rows.rows.map((item) => item.payload) };
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	} finally {
		client.release();
	}
}
export async function getActivityRun(pool: Pool, id: string, key: string) {
	const { scope, rows } = await readSnapshot(pool, id, key, 100);
	return { ...scope, rows, rowsLimited: (scope?.rowCount ?? 0) > 100 };
}
export async function exportActivityRun(pool: Pool, id: string, key: string) {
	const { scope, rows } = await readSnapshot(pool, id, key, 10000);
	if (rows.length !== scope.rowCount)
		throw new Error(
			"Stored activity evidence count is inconsistent; export refused.",
		);
	return {
		source: "sandbox-activity-api-unverified",
		scope,
		completeness: scope.status === "complete" ? "pages_exhausted" : "partial",
		rows,
		disclaimer:
			"Partial runs do not include all requested pages. Even exhausted pages do not prove provider completeness; activities may lag or be rolled up.",
	};
}
function validatePage(run: Run, value: unknown): Page {
	const page = pageSchema.parse(value);
	let previous = run.last_time?.getTime() ?? Number.POSITIVE_INFINITY;
	const ids = new Set<string>();
	for (const entry of page.activity_line_items) {
		const at = Date.parse(entry.settlement_date);
		const wrongScope =
			entry.bank_account_id !== run.bank_account_id ||
			at < run.window_from.getTime() ||
			at >= run.window_to.getTime();
		const wrongOrder =
			at > previous ||
			ids.has(entry.activity_line_item_id) ||
			entry.activity_line_item_id === run.cursor;
		if (wrongScope || wrongOrder)
			throw new Error(
				"Activity page contains inconsistent or repeated evidence.",
			);
		ids.add(entry.activity_line_item_id);
		previous = at;
	}
	if (page.has_more && page.activity_line_items.length === 0)
		throw new Error("Activity page has no usable next cursor.");
	return page;
}
async function savePage(pool: Pool, run: Run, lease: string, page: Page) {
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const active = await client.query(
			"SELECT id FROM column_activity_runs WHERE id=$1 AND lease_id=$2 AND lease_until>now() FOR UPDATE",
			[run.id, lease],
		);
		if (!active.rowCount)
			throw new Error("Activity run lease expired; retry the page.");
		if (run.row_count + page.activity_line_items.length > 10000) {
			await client.query(
				"UPDATE column_activity_runs SET status='partial',lease_id=NULL,lease_until=NULL WHERE id=$1 AND lease_id=$2",
				[run.id, lease],
			);
			await client.query("COMMIT");
			return;
		}
		for (const [position, entry] of page.activity_line_items.entries())
			await client.query(
				"INSERT INTO column_activity_rows (run_id,activity_id,page_number,page_position,settlement_date,payload) VALUES ($1,$2,$3,$4,$5,$6::jsonb)",
				[
					run.id,
					entry.activity_line_item_id,
					run.pages + 1,
					position,
					entry.settlement_date,
					JSON.stringify(entry),
				],
			);
		const last = page.activity_line_items.at(-1);
		const count = run.row_count + page.activity_line_items.length;
		const status = !page.has_more
			? "complete"
			: count >= 10000
				? "partial"
				: "ready";
		await client.query(
			"UPDATE column_activity_runs SET cursor=$3,last_time=$4,status=$5,pages=pages+1,row_count=$6,lease_id=NULL,lease_until=NULL WHERE id=$1 AND lease_id=$2",
			[
				run.id,
				lease,
				last?.activity_line_item_id ?? run.cursor,
				last?.settlement_date ?? run.last_time,
				status,
				count,
			],
		);
		await client.query("COMMIT");
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	} finally {
		client.release();
	}
}
export async function advanceActivityRun(
	pool: Pool,
	id: string,
	key: string,
	fetcher: typeof fetch = fetch,
) {
	assertSandboxKey(key);
	z.string().uuid().parse(id);
	const lease = randomUUID();
	const claimed = await pool.query<Run>(
		`UPDATE column_activity_runs SET lease_id=$2,lease_until=now()+interval '2 minutes' WHERE id=$1 AND key_fingerprint=$3 AND status='ready' AND (lease_until IS NULL OR lease_until<now()) RETURNING id,bank_account_id,transfer_id,window_from,window_to,cursor,last_time,pages,row_count`,
		[id, lease, fingerprint(key)],
	);
	const run = claimed.rows[0];
	if (!run)
		throw new Error(
			"Activity run is complete, partial, busy, missing, or belongs to another sandbox key.",
		);
	try {
		const query = new URLSearchParams({
			limit: "100",
			effective_at_gte: run.window_from.toISOString(),
			effective_at_lt: run.window_to.toISOString(),
		});
		if (run.cursor) query.set("starting_after", run.cursor);
		const response = await fetchWithRateLimitRetry(
			fetcher,
			`https://api.column.com/bank-accounts/${encodeURIComponent(run.bank_account_id)}/activities?${query}`,
			{
				method: "GET",
				headers: {
					Authorization: `Basic ${Buffer.from(`:${key}`).toString("base64")}`,
				},
				signal: AbortSignal.timeout(15000),
			},
		);
		if (!response.ok)
			throw new Error(`Column activities failed (${response.status}).`);
		await savePage(pool, run, lease, validatePage(run, await response.json()));
		return getActivityRun(pool, id, key);
	} catch (error) {
		await pool.query(
			"UPDATE column_activity_runs SET lease_id=NULL,lease_until=NULL WHERE id=$1 AND lease_id=$2",
			[id, lease],
		);
		throw error;
	}
}
