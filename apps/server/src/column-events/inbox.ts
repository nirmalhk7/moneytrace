import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import {
	refreshBatchStatusInTransaction,
	resolvePayoutAttemptInTransaction,
} from "../payouts/store";
import { assertSandboxKey } from "../providers/column";
import {
	hasConflictingReturn,
	matchesPayoutEvidence,
	returnCodes,
} from "./event-evidence";

export const eventSchema = z
	.object({
		id: z.string().min(1).max(160),
		type: z.string().min(1).max(160),
		created_at: z
			.string()
			.regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/)
			.refine((value) => Number.isFinite(Date.parse(value))),
		data: z.record(z.string(), z.unknown()),
	})
	.passthrough();

type Event = z.infer<typeof eventSchema>;
type Outcome = {
	disposition: "applied" | "observed" | "ignored" | "review";
	reason?: string;
};

export class InvalidColumnEvent extends Error {}

export function verifyColumnSignature(
	raw: Buffer,
	signature: unknown,
	secret: string,
): boolean {
	if (typeof signature !== "string" || !/^[0-9a-fA-F]{64}$/.test(signature))
		return false;
	const received = Buffer.from(signature, "hex");
	const expected = createHmac("sha256", secret).update(raw).digest();
	return timingSafeEqual(received, expected);
}

export async function ingestColumnEvent(
	pool: Pool,
	raw: Buffer,
	source: "webhook" | "backfill",
	apiKey: string,
) {
	assertSandboxKey(apiKey);
	const fingerprint = createHash("sha256").update(apiKey).digest("hex");
	let value: unknown;
	try {
		value = JSON.parse(raw.toString("utf8"));
	} catch {
		throw new InvalidColumnEvent("Invalid event JSON.");
	}
	const parsed = eventSchema.safeParse(value);
	if (!parsed.success)
		throw new InvalidColumnEvent("Invalid Column event envelope.");
	const event = parsed.data;
	const transferId = typeof event.data.id === "string" ? event.data.id : null;
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		// Serialize each transfer's event stream, including reordered deliveries.
		await client.query(
			"SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
			[`column-event:${transferId ?? event.id}`],
		);
		if (transferId) {
			const scope = await client.query<{
				provider_key_fingerprint: string | null;
			}>(
				"SELECT provider_key_fingerprint FROM payout_attempts WHERE provider_transfer_id=$1",
				[transferId],
			);
			if (
				scope.rowCount &&
				scope.rows[0]?.provider_key_fingerprint !== fingerprint
			) {
				await client.query("COMMIT");
				return { duplicate: false, conflict: false, disposition: "review" };
			}
		}
		const inserted = await client.query(
			`INSERT INTO column_event_inbox
		 (event_id, event_type, transfer_id, created_at, payload, raw_payload, source, disposition, key_fingerprint)
		 VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, 'received', $8) ON CONFLICT (event_id) DO NOTHING`,
			[
				event.id,
				event.type,
				transferId,
				event.created_at,
				JSON.stringify(event),
				raw,
				source,
				fingerprint,
			],
		);
		if (!inserted.rowCount) {
			return await handleDuplicate(client, event, transferId, fingerprint, raw);
		}
		const outcome = await processEvent(client, event, transferId, fingerprint);
		await client.query("COMMIT");
		return {
			duplicate: false,
			conflict: false,
			disposition: outcome.disposition,
		};
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	} finally {
		client.release();
	}
}

async function handleDuplicate(
	client: PoolClient,
	event: Event,
	transferId: string | null,
	fingerprint: string,
	raw: Buffer,
) {
	const existing = await client.query<{
		same: boolean;
		disputed: boolean;
		disposition: string;
		transfer_id: string | null;
		key_fingerprint: string | null;
	}>(
		"SELECT payload = $2::jsonb AS same, disputed, disposition, transfer_id, key_fingerprint FROM column_event_inbox WHERE event_id = $1 FOR UPDATE",
		[event.id, JSON.stringify(event)],
	);
	const row = existing.rows[0];
	if (row?.key_fingerprint !== fingerprint) {
		await client.query("COMMIT");
		return { duplicate: false, conflict: false, disposition: "review" };
	}
	if (!row?.same) {
		await client.query(
			`SELECT o.id FROM payout_attempts pa JOIN obligations o ON o.id=pa.obligation_id
				 WHERE pa.provider_transfer_id = ANY($1::text[]) ORDER BY o.id FOR UPDATE OF o`,
			[
				[row?.transfer_id, transferId].filter(
					(id): id is string => typeof id === "string",
				),
			],
		);
		await client.query(
			"INSERT INTO column_event_conflicts (event_id, transfer_id, payload, raw_payload) VALUES ($1, $2, $3::jsonb, $4)",
			[event.id, transferId, JSON.stringify(event), raw],
		);
		await client.query(
			"UPDATE column_event_inbox SET disputed = true, reason = 'Conflicting copies of event ID require review.' WHERE event_id = $1",
			[event.id],
		);
		await client.query("COMMIT");
		return { duplicate: false, conflict: true, disposition: "review" };
	}
	if (!row.disputed && row.disposition === "review") {
		const retried = await processEvent(client, event, transferId, fingerprint);
		await client.query("COMMIT");
		return {
			duplicate: true,
			conflict: false,
			disposition: retried.disposition,
		};
	}
	await client.query("COMMIT");
	return {
		duplicate: true,
		conflict: row.disputed,
		disposition: row.disposition,
	};
}

async function processEvent(
	client: PoolClient,
	event: Event,
	transferId: string | null,
	fingerprint: string,
): Promise<Outcome> {
	const outcome = await applyEvent(client, event, transferId, fingerprint);
	await recordOutcome(client, event.id, outcome);
	if (
		outcome.disposition === "applied" &&
		transferId &&
		[
			"ach.outgoing_transfer.settled",
			"ach.outgoing_transfer.completed",
		].includes(event.type)
	) {
		await applyWaitingReturns(
			client,
			transferId,
			event.created_at,
			fingerprint,
		);
	}
	return outcome;
}

async function recordOutcome(client: PoolClient, id: string, outcome: Outcome) {
	await client.query(
		"UPDATE column_event_inbox SET disposition = $2, reason = $3, processed_at = now() WHERE event_id = $1",
		[id, outcome.disposition, outcome.reason ?? null],
	);
}

async function applyWaitingReturns(
	client: PoolClient,
	transferId: string,
	settledAt: string,
	fingerprint: string,
) {
	const waiting = await client.query<{ payload: unknown }>(
		`SELECT payload FROM column_event_inbox
	 WHERE transfer_id = $1 AND event_type = 'ach.outgoing_transfer.returned'
	 AND disposition = 'review' AND reason = 'Awaiting earlier settlement evidence.'
	 AND disputed = false AND created_at > $2 AND key_fingerprint=$3 ORDER BY created_at, event_id FOR UPDATE`,
		[transferId, settledAt, fingerprint],
	);
	for (const row of waiting.rows) {
		const event = eventSchema.parse(row.payload);
		await recordOutcome(
			client,
			event.id,
			await applyEvent(client, event, transferId, fingerprint),
		);
	}
}

async function applyEvent(
	client: PoolClient,
	event: Event,
	transferId: string | null,
	fingerprint: string,
): Promise<Outcome> {
	const prefix = "ach.outgoing_transfer.";
	if (!event.type.startsWith(prefix) || !transferId)
		return {
			disposition: "review",
			reason: !event.type.startsWith(prefix)
				? "Unsupported event type."
				: "Missing transfer ID.",
		};
	const disputed = await client.query(
		`SELECT 1 FROM column_event_inbox WHERE transfer_id=$1 AND disputed=true
	 UNION ALL SELECT 1 FROM column_event_conflicts WHERE transfer_id=$1
	 UNION ALL SELECT 1 FROM column_evidence_lookup_reviews WHERE transfer_id=$1 LIMIT 1`,
		[transferId],
	);
	if (disputed.rowCount)
		return {
			disposition: "review",
			reason: "A conflicting event for this transfer requires manual review.",
		};
	const found = await client.query<{
		id: string;
		status: string;
		provider_mode: string | null;
		return_code: string | null;
		obligation_id: string;
		provider_request: { bankAccountId: string; amount: string } | null;
		provider_key_fingerprint: string | null;
	}>(
		"SELECT id, status, provider_mode, provider_request, provider_key_fingerprint, return_code, obligation_id FROM payout_attempts WHERE provider_transfer_id = $1 FOR UPDATE",
		[transferId],
	);
	const attempt = found.rows[0];
	if (
		!attempt ||
		attempt.provider_mode !== "column" ||
		attempt.provider_key_fingerprint !== fingerprint ||
		!attempt.provider_request
	)
		return {
			disposition: "review",
			reason: "No matching Column payout and immutable request.",
		};
	// Serialize any review outcome with creation of a new payout for this obligation.
	await client.query("SELECT id FROM obligations WHERE id=$1 FOR UPDATE", [
		attempt.obligation_id,
	]);
	const data = event.data;
	if (!matchesPayoutEvidence(data, attempt.provider_request)) {
		return {
			disposition: "review",
			reason: "Transfer evidence differs from the stored payout request.",
		};
	}
	return applyValidatedEvent(client, event, transferId, attempt);
}

async function applyValidatedEvent(
	client: PoolClient,
	event: Event,
	transferId: string,
	attempt: { id: string; status: string; return_code: string | null },
): Promise<Outcome> {
	const data = event.data;
	const action = event.type.slice("ach.outgoing_transfer.".length);
	const classified = classifyAction(action);
	if (classified) return classified;
	const chronology = await reviewChronology(
		client,
		event,
		transferId,
		attempt.status,
		action,
	);
	if (chronology) return chronology;
	const stateReview = reviewPayoutState(attempt.status, action);
	if (stateReview) return stateReview;
	return applyResolution(client, data, attempt, action);
}
function classifyAction(action: string): Outcome | null {
	if (
		[
			"initiated",
			"manual_review",
			"pending_submission",
			"submitted",
			"hold_created",
		].includes(action)
	)
		return { disposition: "observed" };
	if (
		[
			"noc",
			"return_dishonored",
			"return_dishonored_funds_unlocked",
			"return_contested",
		].includes(action)
	)
		return {
			disposition: "review",
			reason: "Notification or return dispute needs operator review.",
		};
	if (!["settled", "completed", "returned", "canceled"].includes(action))
		return { disposition: "review", reason: "Unsupported ACH state." };
	return null;
}

async function reviewChronology(
	client: PoolClient,
	event: Event,
	transferId: string,
	status: string,
	action: string,
): Promise<Outcome | null> {
	if (status === "returned" && ["settled", "completed"].includes(action)) {
		const returned = await client.query<{ latest: Date | null }>(
			"SELECT max(created_at) AS latest FROM column_event_inbox WHERE transfer_id=$1 AND event_type='ach.outgoing_transfer.returned' AND disposition='applied'",
			[transferId],
		);
		const latest = returned.rows[0]?.latest;
		return latest && Date.parse(event.created_at) < latest.getTime()
			? {
					disposition: "ignored",
					reason: "Earlier settlement arrived after return.",
				}
			: {
					disposition: "review",
					reason: "Settlement timing contradicts the recorded return.",
				};
	}
	if (action === "returned" && status === "settled") {
		const settled = await client.query<{ latest: Date | null }>(
			"SELECT max(created_at) AS latest FROM column_event_inbox WHERE transfer_id=$1 AND event_type IN ('ach.outgoing_transfer.settled','ach.outgoing_transfer.completed') AND disposition='applied'",
			[transferId],
		);
		const latest = settled.rows[0]?.latest;
		if (latest && Date.parse(event.created_at) <= latest.getTime())
			return {
				disposition: "review",
				reason: "Return timing does not follow settlement evidence.",
			};
	}
	return null;
}

function reviewPayoutState(status: string, action: string): Outcome | null {
	if (!["submitted", "settled", "returned"].includes(status))
		return {
			disposition: "review",
			reason: "Payout is not in a resolvable state.",
		};
	if (action === "returned" && status === "submitted")
		return {
			disposition: "review",
			reason: "Awaiting earlier settlement evidence.",
		};
	if (action === "canceled" && status !== "submitted")
		return {
			disposition: "review",
			reason: "Cancellation after settlement is contradictory.",
		};
	return null;
}

async function applyResolution(
	client: PoolClient,
	data: Event["data"],
	attempt: { id: string; status: string; return_code: string | null },
	action: string,
): Promise<Outcome> {
	const codes = returnCodes(data);
	if (codes.length > 1)
		return { disposition: "review", reason: "Conflicting return codes." };
	const result =
		action === "settled" || action === "completed" ? "settled" : "returned";
	const code = action === "canceled" ? "CANCELED" : codes[0];
	if (hasConflictingReturn(action, attempt.status, attempt.return_code, code)) {
		return {
			disposition: "review",
			reason: "Return code differs from the recorded return.",
		};
	}
	const batchId = await resolvePayoutAttemptInTransaction(
		client,
		attempt.id,
		result,
		{
			returnCode: code,
			allowLateReturn: action !== "canceled",
			providerMode: "column",
		},
	);
	await client.query(
		`UPDATE payout_attempts SET provider_status = CASE WHEN provider_status = 'completed' AND $2 = 'settled' THEN provider_status ELSE $2 END,
		 return_code = CASE WHEN status = 'returned' AND return_code IS NULL THEN $3 ELSE return_code END,
		 updated_at = now() WHERE id = $1`,
		[attempt.id, action, code ?? null],
	);
	await refreshBatchStatusInTransaction(client, batchId);
	return { disposition: "applied" };
}
