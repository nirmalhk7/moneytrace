import {
	type ColumnReturnReplay,
	demoExpected,
	demoSteps,
	parseColumnEvents,
	returnedEvent,
	settledEvent,
} from "@money-trace/domain";
import type { Pool } from "pg";

import { resolvePayoutAttempt } from "../payouts/store";
import { receiveReplayEvent } from "../reconciliation/events";

export async function replayColumnReturn(
	pool: Pool,
	attemptId: string,
	transferId: string,
): Promise<ColumnReturnReplay> {
	const fixture = demoSteps.at(-1);
	if (!fixture || !transferId)
		throw new Error("Missing return replay fixture or transfer.");
	const events = fixture.events.map((event) => ({
		...event,
		data: { ...event.data, id: transferId },
	}));
	const expected = { ...demoExpected, transferId };
	const deliveries: ColumnReturnReplay["deliveries"] = [];
	let newestEvent = "";
	for (const [index, payload] of events.entries()) {
		const [event] = parseColumnEvents(JSON.stringify([payload]));
		if (!event) throw new Error("Missing outgoing ACH observation.");
		const firstSeen = await receiveReplayEvent(pool, {
			eventId: event.id,
			eventType: event.type,
			transferId: event.transferId,
			payload,
		});
		let decision: ColumnReturnReplay["deliveries"][number]["decision"] =
			"duplicate";
		if (firstSeen) {
			decision = "older_observation";
			if (event.createdAt > newestEvent) {
				if (event.type === settledEvent) {
					await resolvePayoutAttempt(pool, attemptId, "settled");
				} else if (event.type === returnedEvent) {
					await resolvePayoutAttempt(
						pool,
						attemptId,
						"returned",
						event.returnCodes[0],
					);
				} else {
					throw new Error("Unexpected newer provider observation in replay.");
				}
				newestEvent = event.createdAt;
				decision = "applied";
			}
		}
		deliveries.push({
			event,
			decision,
			deliveredAt: new Date(Date.UTC(2026, 11, 18, 17, index)).toISOString(),
		});
	}
	const outcome = await pool.query<{
		attemptStatus: string;
		obligationStatus: string;
		attemptCount: number;
		returnCode: string;
	}>(
		`SELECT pa.status AS "attemptStatus", o.status AS "obligationStatus",
		        pa.return_code AS "returnCode",
		        (SELECT count(*)::int FROM payout_attempts) AS "attemptCount"
		 FROM payout_attempts pa JOIN obligations o ON o.id = pa.obligation_id
		 WHERE pa.id = $1 AND pa.provider_transfer_id = $2`,
		[attemptId, transferId],
	);
	const statuses = outcome.rows[0];
	if (!statuses)
		throw new Error(
			"Replayed transfer did not match the expected payout attempt.",
		);
	return {
		expected,
		deliveries,
		report: fixture.report.map((row) => ({
			...row,
			transaction_id: transferId,
		})),
		...statuses,
	};
}
