import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";

import { startServer } from "../src/app";

let app: FastifyInstance | undefined;

afterEach(async () => {
	await app?.close();
	vi.unstubAllEnvs();
});

describe("local server startup", () => {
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
