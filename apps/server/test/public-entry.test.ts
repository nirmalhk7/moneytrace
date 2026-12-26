import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import handler from "../../../api/index";

describe("public serverless entry", () => {
	const server = createServer(handler);
	let base: string;
	beforeAll(async () => {
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const address = server.address();
		if (!address || typeof address === "string")
			throw new Error("Missing address");
		base = `http://127.0.0.1:${address.port}`;
	});
	afterAll(async () => {
		await new Promise<void>((resolve, reject) =>
			server.close((error) => (error ? reject(error) : resolve())),
		);
	});
	it.each([
		["GET", "/api/overview"],
		["GET", "/api/exception-cases/export?source=synthetic&externalId=case"],
		["POST", "/api/exception-cases/dispositions"],
		["POST", "/api/exception-cases/evidence"],
		["POST", "/api/payout-batches"],
		["POST", "/api/obligations/anything/retry"],
		["POST", "/api/column/webhook"],
		["GET", "/api/index?__money_trace_path=column%2Factivity-runs"],
		["PATCH", "/api/contractors/anything"],
		["POST", "/api/incidents/runs"],
		["POST", "/api/reconciliation/repairs"],
		["OPTIONS", "/api/payout-batches"],
	])("rejects %s %s regardless of forged credentials", async (method, path) => {
		const response = await fetch(base + path, {
			method,
			headers: {
				authorization: "Bearer forged",
				origin: "https://attacker.example",
				"column-signature": "forged",
			},
		});
		expect(response.status).toBe(404);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(await response.json()).toEqual({
			error: "API unavailable in the public demo.",
		});
	});
});
