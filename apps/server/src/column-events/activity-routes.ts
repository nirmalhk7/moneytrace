import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { assertSandboxKey } from "../providers/column";
import { compareBucketEvidence } from "../reconciliation/bucket-match";
import {
	advanceActivityRun,
	exportActivityRun,
	getActivityRun,
	startActivityRun,
} from "./activities";
type Config = {
	bankMode: "column" | "replay";
	localEvidenceTools?: boolean | undefined;
	columnApiKey?: string | undefined;
	columnFetcher?: typeof fetch | undefined;
};
function keyForLocalEvidence(config: Config): string {
	if (!config.localEvidenceTools || config.bankMode !== "column")
		throw new Error("Local sandbox evidence tools are disabled.");
	assertSandboxKey(config.columnApiKey);
	return config.columnApiKey;
}
export function registerActivityRoutes(
	app: FastifyInstance,
	pool: Pool,
	config: Config,
) {
	app.post("/api/column/report-ledger-comparison", async (request) =>
		compareBucketEvidence(pool, request.body, keyForLocalEvidence(config)),
	);
	app.post("/api/column/activity-runs", async (request, reply) =>
		reply
			.status(201)
			.send(
				await startActivityRun(pool, request.body, keyForLocalEvidence(config)),
			),
	);
	app.get<{ Params: { runId: string } }>(
		"/api/column/activity-runs/:runId/export",
		async (request) =>
			exportActivityRun(
				pool,
				request.params.runId,
				keyForLocalEvidence(config),
			),
	);
	app.get<{ Params: { runId: string } }>(
		"/api/column/activity-runs/:runId",
		async (request) =>
			getActivityRun(pool, request.params.runId, keyForLocalEvidence(config)),
	);
	app.post<{ Params: { runId: string } }>(
		"/api/column/activity-runs/:runId/advance",
		async (request) =>
			advanceActivityRun(
				pool,
				request.params.runId,
				keyForLocalEvidence(config),
				config.columnFetcher,
			),
	);
}
