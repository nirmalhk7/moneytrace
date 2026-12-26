import { afterEach, describe, expect, it, vi } from "vitest";

import { request, setOperatorToken } from "./api";

afterEach(() => {
	setOperatorToken("");
	vi.unstubAllGlobals();
});

describe("request", () => {
	it("sends the memory-only operator token only to local API paths", async () => {
		const fetchMock = vi.fn().mockImplementation(async () => Response.json({}));
		vi.stubGlobal("fetch", fetchMock);
		setOperatorToken("example-token");
		await request("/api/overview");
		await request("https://other.example/api/overview");
		expect(fetchMock.mock.calls[0]?.[1].headers.Authorization).toBe(
			"Bearer example-token",
		);
		expect(fetchMock.mock.calls[1]?.[1].headers.Authorization).toBeUndefined();
	});
	it("does not send a JSON content type for bodyless requests", async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		);
		vi.stubGlobal("fetch", fetchMock);

		await request("/api/jobs/job_123/approve", { method: "POST" });

		const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(init.method).toBe("POST");
		expect(init.body).toBeUndefined();
		expect(init.headers).not.toHaveProperty("Content-Type");
	});
});
