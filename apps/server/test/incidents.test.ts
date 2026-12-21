import {
	type IncidentEvidence,
	normalizeIncidentEvidence,
	verifyIncidentEvidence,
} from "@money-trace/domain";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildApp } from "../src/app";
import { createIsolatedTestPool } from "./test-pool";

let pool: Pool;
let app: FastifyInstance;
let cleanup: () => Promise<void>;

describe("incident replay API", () => {
	beforeAll(async () => {
		const isolated = await createIsolatedTestPool();
		pool = isolated.pool;
		cleanup = isolated.cleanup;
		app = buildApp(pool, {
			bankMode: "replay",
			databaseUrl:
				process.env.TEST_DATABASE_URL ??
				"postgres://money_trace:money_trace@127.0.0.1:5432/money_trace_test",
		});
		await app.ready();
	});

	afterAll(async () => {
		await app.close();
		await cleanup();
	});

	it.each(["lost_response", "missing_ledger", "late_return"] as const)(
		"runs %s in an isolated replay ledger and exports verifiable evidence",
		async (scenario) => {
			const response = await app.inject({
				method: "POST",
				url: "/api/incidents/runs",
				payload: { scenario },
			});
			const body = response.json();

			expect(response.statusCode, JSON.stringify(body)).toBe(201);
			expect(body.evidence.scenario).toBe(scenario);
			expect(body.evidence.source).toBe("replay");
			expect(body.verification).toEqual({ valid: true, findings: [] });
			expect(body.evidence.amountMinor).toBe("9000");
			if (scenario === "late_return") {
				const evidence: IncidentEvidence = body.evidence;
				const replay = evidence.columnReplay;
				if (!replay) throw new Error("Missing Column replay.");
				expect(evidence.version).toBe(2);
				expect(replay.deliveries.map(({ decision }) => decision)).toEqual([
					"applied",
					"applied",
					"older_observation",
					"duplicate",
					"duplicate",
				]);
				expect(replay.attemptStatus).toBe("returned");
				expect(replay.obligationStatus).toBe("due");
				expect(
					verifyIncidentEvidence(normalizeIncidentEvidence(evidence)).valid,
				).toBe(true);
				const { columnReplay: _columnReplay, ...withoutReplay } = evidence;
				const altered = {
					...withoutReplay,
					columnReplay: {
						...replay,
						report: replay.report.map((row, index) =>
							index === 1 ? { ...row, available_amount: "-9000" } : row,
						),
					},
				};
				expect(verifyIncidentEvidence(altered).valid).toBe(false);
				expect(verifyIncidentEvidence(withoutReplay).valid).toBe(false);
			}
			const stored = await app.inject({
				method: "GET",
				url: `/api/incidents/runs/${body.evidence.runId}`,
			});
			expect(stored.statusCode).toBe(200);
			expect(stored.json().evidence).toEqual(body.evidence);
			await expect(
				pool.query("UPDATE incident_runs SET evidence = '{}' WHERE id = $1", [
					body.evidence.runId,
				]),
			).rejects.toThrow("Incident run evidence is immutable.");

			const mainLedger = await pool.query<{ cash: string }>(
				"SELECT sum(debit_minor - credit_minor)::text AS cash FROM ledger_entries WHERE account = 'bank_cash'",
			);
			expect(mainLedger.rows[0]?.cash).toBe("1000000");
		},
	);

	it("isolates concurrent return replays and reads their evidence after a new app starts", async () => {
		const runs = await Promise.all(
			Array.from({ length: 2 }, () =>
				app.inject({
					method: "POST",
					url: "/api/incidents/runs",
					payload: { scenario: "late_return" },
				}),
			),
		);
		const runIds = runs.map((response) => {
			expect(response.statusCode, response.body).toBe(201);
			const { evidence, verification } = response.json();
			expect(verification.valid).toBe(true);
			expect(evidence.columnReplay.attemptCount).toBe(1);
			expect(evidence.columnReplay.returnCode).toBe("R02");
			return evidence.runId;
		});
		expect(new Set(runIds).size).toBe(2);
		const restarted = buildApp(pool, { bankMode: "replay" });
		try {
			for (const id of runIds) {
				const response = await restarted.inject({
					method: "GET",
					url: `/api/incidents/runs/${id}`,
				});
				expect(response.statusCode).toBe(200);
				expect(response.json().verification.valid).toBe(true);
			}
		} finally {
			await restarted.close();
		}
	});
});
