import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createIsolatedTestPool } from "./test-pool";

let app: FastifyInstance;
let pool: Pool;
let cleanup: () => Promise<void>;

describe("external obligation import", () => {
	beforeAll(async () => {
		const isolated = await createIsolatedTestPool();
		pool = isolated.pool;
		cleanup = isolated.cleanup;
		app = buildApp(pool, { bankMode: "replay" });
		await app.ready();
	});
	afterAll(async () => {
		await app.close();
		await cleanup();
	});
	it("deduplicates concurrent imports and rejects a changed mapping", async () => {
		const payload = {
			source: "synthetic",
			externalId: "order-1",
			bankAccountId: "bacc-demo",
			beneficiaryReference: "beneficiary-a",
			amountMinor: "60000",
			currency: "USD",
		};
		const responses = await Promise.all(
			Array.from({ length: 2 }, () =>
				app.inject({
					method: "POST",
					url: "/api/external-obligations",
					payload,
				}),
			),
		);
		expect(responses.map((response) => response.statusCode).sort()).toEqual([
			200, 201,
		]);
		const conflict = await app.inject({
			method: "POST",
			url: "/api/external-obligations",
			payload: { ...payload, bankAccountId: "wrong" },
		});
		expect(conflict.statusCode).toBe(409);
		const result = await app.inject({
			method: "GET",
			url: "/api/external-obligations",
		});
		expect(result.json().obligations).toHaveLength(1);
		await expect(
			pool.query("UPDATE external_obligations SET amount_minor = 1"),
		).rejects.toThrow("append-only");
	});
});
