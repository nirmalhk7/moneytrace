import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import type { AppConfig } from "../app";
import { parseBody } from "../parse-body";
import { createFundingReserveLab } from "./funding-reserve";
import { createIncidentRun, getIncidentRun } from "./runs";

export function registerIncidentRoutes(
	app: FastifyInstance,
	pool: Pool,
	config: AppConfig,
): void {
	app.post("/api/incidents/funding-reserve", async (_request, reply) => {
		if (config.bankMode !== "replay" || !config.databaseUrl) {
			throw new Error(
				"Funding lab requires replay mode and a configured database URL.",
			);
		}
		return reply
			.status(201)
			.send(await createFundingReserveLab(pool, config.databaseUrl));
	});
	app.get<{ Params: { runId: string } }>(
		"/api/incidents/funding-reserve/:runId",
		async (request) => {
			if (!z.string().uuid().safeParse(request.params.runId).success)
				throw new Error("Funding run ID must be a UUID.");
			const result = await pool.query<{ evidence: unknown }>(
				"SELECT evidence FROM funding_lab_runs WHERE id=$1",
				[request.params.runId],
			);
			if (!result.rows[0]) throw new Error("Funding run not found.");
			return result.rows[0].evidence;
		},
	);
	app.post("/api/incidents/runs", async (request, reply) => {
		if (!config.databaseUrl) {
			throw new Error("Incident replay requires a configured database URL.");
		}
		const body = parseBody(
			z.object({
				scenario: z.enum(["lost_response", "missing_ledger", "late_return"]),
			}),
			request.body,
		);
		const result = await createIncidentRun(
			pool,
			config.databaseUrl,
			body.scenario,
		);
		return reply.status(201).send(result);
	});

	app.get<{ Params: { runId: string } }>(
		"/api/incidents/runs/:runId",
		async (request) => {
			if (!z.string().uuid().safeParse(request.params.runId).success) {
				throw new Error("Incident run ID must be a UUID.");
			}
			return getIncidentRun(pool, request.params.runId);
		},
	);
}
