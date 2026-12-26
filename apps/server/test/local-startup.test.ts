import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

import { startServer } from "../src/app";

let app: FastifyInstance | undefined;

afterEach(async () => {
	await app?.close();
	vi.unstubAllEnvs();
});

describe("local server startup", () => {
	it("rejects an unknown bank mode rather than silently falling back", async () => {
		vi.stubEnv("BANK_MODE", "operator-repla");
		await expect(startServer()).rejects.toThrow("Unknown BANK_MODE");
	});
	it("requires an operator token for every route in operator replay mode", async () => {
		const token = "a".repeat(64);
		vi.stubEnv("BANK_MODE", "operator-replay");
		vi.stubEnv("OPERATOR_TOKEN", token);
		vi.stubEnv(
			"DATABASE_URL",
			process.env.TEST_DATABASE_URL ??
				"postgres://money_trace:money_trace@127.0.0.1:5432/money_trace_test",
		);
		vi.stubEnv(
			"DATABASE_URL_UNPOOLED",
			process.env.TEST_DATABASE_URL ??
				"postgres://money_trace:money_trace@127.0.0.1:5432/money_trace_test",
		);
		vi.stubEnv("PORT", "0");
		app = await startServer();
		const address = app.server.address();
		if (!address || typeof address === "string")
			throw new Error("Missing local address");
		const localUrl = `http://127.0.0.1:${address.port}/api/overview`;
		expect((await fetch(localUrl)).status).toBe(401);
		expect(
			(await fetch(localUrl, { headers: { authorization: `Bearer ${token}` } }))
				.status,
		).toBe(200);
		for (const url of [
			"/api/overview",
			"/api/jobs",
			"/api/payout-batches",
			"/api/column/webhook",
		]) {
			const result = await app.inject({
				method: url === "/api/overview" ? "GET" : "POST",
				url,
				headers: {
					authorization: "Bearer forged",
					origin: "https://untrusted.example",
				},
			});
			expect(result.statusCode).toBe(401);
		}
		const wrongToken = await app.inject({
			method: "GET",
			url: "/api/overview",
			headers: { authorization: `Bearer ${"b".repeat(64)}` },
		});
		expect(wrongToken.statusCode).toBe(401);
		const preflight = await app.inject({
			method: "OPTIONS",
			url: "/api/payout-batches",
			headers: {
				origin: "https://untrusted.example",
				"access-control-request-method": "POST",
				"access-control-request-headers": "authorization",
			},
		});
		expect(preflight.statusCode).toBe(401);
		expect(preflight.headers["access-control-allow-origin"]).toBeUndefined();
		const authorized = await app.inject({
			method: "GET",
			url: "/api/overview",
			headers: { authorization: `Bearer ${token}` },
		});
		expect(authorized.statusCode).toBe(200);
		expect(authorized.json().bankMode).toBe("replay");
	});
	it("refuses operator replay without a valid token", async () => {
		vi.stubEnv("BANK_MODE", "operator-replay");
		vi.stubEnv("OPERATOR_TOKEN", "short");
		await expect(startServer()).rejects.toThrow("Operator replay requires");
	});
	it("fails closed before opening the server in Column mode", async () => {
		vi.stubEnv("BANK_MODE", "column");
		vi.stubEnv("COLUMN_API_KEY", "test_example");
		await expect(startServer()).rejects.toThrow("Column mode is disabled");
	});
	it("starts with the direct migration connection while the runtime connection is unavailable", async () => {
		vi.stubEnv(
			"DATABASE_URL",
			"postgres://invalid:invalid@127.0.0.1:1/invalid",
		);
		vi.stubEnv(
			"DATABASE_URL_UNPOOLED",
			process.env.TEST_DATABASE_URL ??
				"postgres://money_trace:money_trace@127.0.0.1:5432/money_trace_test",
		);
		vi.stubEnv("BANK_MODE", "replay");
		vi.stubEnv("PORT", "0");
		app = await startServer();
		expect(app.server.listening).toBe(true);
	});
});
