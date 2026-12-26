import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { assertSandboxKey, fetchWithRateLimitRetry } from "../providers/column";
import { safeEvidence } from "./safe-evidence";

const time = z.string().datetime({ offset: true });
const inputSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("returns"),
		transferId: z.string().min(1).max(160),
		from: time,
		to: time,
	}),
	z.object({
		kind: z.literal("deliveries"),
		transferId: z.string().min(1).max(160),
		eventId: z.string().min(1).max(160),
	}),
]);
const digest = (key: string) => createHash("sha256").update(key).digest("hex");
const object = z.object({ id: z.string().min(1).optional() }).passthrough();
const pages = {
	returns: z.object({
		ach_returns: z
			.array(object.extend({ ach_transfer_id: z.string(), created_at: time }))
			.max(100),
		has_more: z.boolean().optional(),
	}),
	deliveries: z.object({
		webhook_deliveries: z
			.array(
				object.extend({
					event: z.object({ id: z.string() }).passthrough(),
					status: z.string(),
					scheduled_at: time,
				}),
			)
			.max(100),
		has_more: z.boolean().optional(),
	}),
};

export async function startLookup(pool: Pool, input: unknown, apiKey: string) {
	assertSandboxKey(apiKey);
	const data = inputSchema.parse(input);
	if (data.kind === "returns" && Date.parse(data.from) > Date.parse(data.to))
		throw new Error("Invalid return lookup time window.");
	const known = await pool.query(
		"SELECT id FROM payout_attempts WHERE provider_transfer_id=$1 AND provider_mode='column' AND provider_request IS NOT NULL AND provider_key_fingerprint=$2",
		[data.transferId, digest(apiKey)],
	);
	if (!known.rowCount)
		throw new Error(
			"A known Column payout with matching sandbox credential is required.",
		);
	if (data.kind === "deliveries") {
		const event = await pool.query(
			"SELECT 1 FROM column_event_inbox WHERE event_id=$1 AND transfer_id=$2",
			[data.eventId, data.transferId],
		);
		if (!event.rowCount)
			throw new Error("The event must belong to this payout.");
	}
	const id = randomUUID();
	await pool.query(
		"INSERT INTO column_evidence_lookups (id,kind,transfer_id,event_id,created_from,created_to,key_fingerprint) VALUES ($1,$2,$3,$4,$5,$6,$7)",
		[
			id,
			data.kind,
			data.transferId,
			data.kind === "deliveries" ? data.eventId : null,
			data.kind === "returns" ? data.from : null,
			data.kind === "returns" ? data.to : null,
			digest(apiKey),
		],
	);
	return { id };
}

export async function getLookup(pool: Pool, id: string, apiKey: string) {
	assertSandboxKey(apiKey);
	z.string().uuid().parse(id);
	const result = await pool.query(
		`SELECT id,kind,transfer_id AS "transferId",event_id AS "eventId",state,pages,reason,
		 (SELECT reason FROM column_evidence_lookup_reviews WHERE run_id=column_evidence_lookups.id) AS "reviewReason"
		 FROM column_evidence_lookups WHERE id=$1 AND key_fingerprint=$2`,
		[id, digest(apiKey)],
	);
	if (!result.rowCount)
		throw new Error("Lookup not found for this sandbox key.");
	const entries = await pool.query(
		"SELECT page_number AS page,observed FROM column_evidence_lookup_pages WHERE run_id=$1 ORDER BY page_number",
		[id],
	);
	return {
		...result.rows[0],
		evidence: entries.rows.map((entry) => ({
			...entry,
			observed: Array.isArray(entry.observed)
				? entry.observed.map((value: unknown) =>
						safeEvidence(object.parse(value), result.rows[0].kind),
					)
				: [],
		})),
	};
}

type Run = {
	kind: "returns" | "deliveries";
	transfer_id: string;
	event_id: string | null;
	created_from: Date | null;
	created_to: Date | null;
	pages: number;
};
type LookupPage = {
	observed: z.infer<typeof object>[];
	state: "complete" | "uncertain";
	reason: string | null;
};
function lookupPath(run: Run): string {
	if (run.kind === "returns") {
		const query = new URLSearchParams({ limit: "100" });
		if (!run.created_from || !run.created_to)
			throw new Error("Lookup time window is missing.");
		query.set("created.gte", run.created_from.toISOString());
		query.set("created.lte", run.created_to.toISOString());
		return `/transfers/ach/returns?${query}`;
	}
	if (!run.event_id) throw new Error("Lookup event is missing.");
	return `/webhook-deliveries/event/${encodeURIComponent(run.event_id)}`;
}
function parseLookupPage(run: Run, body: unknown): LookupPage {
	let rows: z.infer<typeof object>[];
	let hasMore: boolean | undefined;
	if (run.kind === "returns") {
		const page = pages.returns.parse(body);
		if (
			page.ach_returns.some(
				(row) =>
					!run.created_from ||
					!run.created_to ||
					Date.parse(row.created_at) < run.created_from.getTime() ||
					Date.parse(row.created_at) > run.created_to.getTime(),
			)
		)
			throw new Error("Return evidence falls outside the requested window.");
		rows = page.ach_returns;
		hasMore = page.has_more;
	} else {
		const page = pages.deliveries.parse(body);
		if (page.webhook_deliveries.some((row) => row.event.id !== run.event_id))
			throw new Error("Delivery evidence belongs to a different event.");
		rows = page.webhook_deliveries;
		hasMore = page.has_more;
	}
	const ids = rows.flatMap((row) => (row.id ? [row.id] : []));
	const repeated = new Set(ids).size !== ids.length;
	// The documented objects do not identify the cursor field; do not infer it.
	const state = !repeated && hasMore === false ? "complete" : "uncertain";
	const reason =
		state === "uncertain"
			? repeated
				? "Provider response repeated a cursor or ID; review manually."
				: "Provider response did not supply both a completeness indicator and a usable next cursor; review manually."
			: null;
	const observed =
		run.kind === "returns"
			? rows.filter((row) => row.ach_transfer_id === run.transfer_id)
			: rows;
	return {
		observed: observed.map((row) => safeEvidence(row, run.kind)),
		state,
		reason,
	};
}
async function saveLookupPage(
	pool: Pool,
	id: string,
	lease: string,
	run: Run,
	page: LookupPage,
) {
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const active = await client.query(
			"SELECT 1 FROM column_evidence_lookups WHERE id=$1 AND lease_id=$2 AND lease_until>now() FOR UPDATE",
			[id, lease],
		);
		if (!active.rowCount)
			throw new Error("Lookup lease expired; retry the page.");
		if (
			run.kind === "returns" &&
			(page.observed.length > 0 || page.state === "uncertain")
		) {
			await client.query(
				"SELECT o.id FROM payout_attempts pa JOIN obligations o ON o.id=pa.obligation_id WHERE pa.provider_transfer_id=$1 FOR UPDATE OF o",
				[run.transfer_id],
			);
			await client.query(
				"INSERT INTO column_evidence_lookup_reviews (run_id,transfer_id,reason) VALUES ($1,$2,$3)",
				[
					id,
					run.transfer_id,
					page.state === "uncertain"
						? "Return lookup is incomplete; manual review is required before payout or ledger changes."
						: "Return lookup evidence requires manual review before payout or ledger changes.",
				],
			);
		}
		await client.query(
			"INSERT INTO column_evidence_lookup_pages (run_id,page_number,observed) VALUES ($1,$2,$3::jsonb)",
			[id, run.pages + 1, JSON.stringify(page.observed)],
		);
		await client.query(
			"UPDATE column_evidence_lookups SET state=$3,reason=$4,pages=pages+1,lease_id=NULL,lease_until=NULL WHERE id=$1 AND lease_id=$2",
			[id, lease, page.state, page.reason],
		);
		await client.query("COMMIT");
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	} finally {
		client.release();
	}
}
export async function advanceLookup(
	pool: Pool,
	id: string,
	apiKey: string,
	fetcher: typeof fetch = fetch,
) {
	assertSandboxKey(apiKey);
	z.string().uuid().parse(id);
	const lease = randomUUID();
	const claim = await pool.query<Run>(
		`UPDATE column_evidence_lookups SET lease_id=$2,lease_until=now()+interval '2 minutes' WHERE id=$1 AND key_fingerprint=$3 AND state='ready' AND (lease_until IS NULL OR lease_until<now()) RETURNING kind,transfer_id,event_id,created_from,created_to,pages`,
		[id, lease, digest(apiKey)],
	);
	const run = claim.rows[0];
	if (!run)
		throw new Error(
			"Lookup is complete, uncertain, busy, missing, or belongs to another sandbox key.",
		);
	try {
		const response = await fetchWithRateLimitRetry(
			fetcher,
			`https://api.column.com${lookupPath(run)}`,
			{
				method: "GET",
				headers: {
					Authorization: `Basic ${Buffer.from(`:${apiKey}`).toString("base64")}`,
				},
				signal: AbortSignal.timeout(15000),
			},
		);
		if (!response.ok)
			throw new Error(`Column evidence lookup failed (${response.status}).`);
		const page = parseLookupPage(run, await response.json());
		await saveLookupPage(pool, id, lease, run, page);
		return getLookup(pool, id, apiKey);
	} catch (error) {
		await pool.query(
			"UPDATE column_evidence_lookups SET lease_id=NULL,lease_until=NULL WHERE id=$1 AND lease_id=$2",
			[id, lease],
		);
		throw error;
	}
}
