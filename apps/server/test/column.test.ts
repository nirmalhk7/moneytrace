import { describe, expect, it, vi } from "vitest";

import { createAchTransfer, getAchTransfer } from "../src/providers/column";

describe("Column ACH adapter", () => {
	it.each([undefined, "live_key", "", "test_", "test_ bad", " test_key"])(
		"rejects invalid key %s before either request",
		async (apiKey) => {
			const fetcher = vi.fn<typeof fetch>();
			await expect(
				createAchTransfer(
					{
						apiKey: apiKey as string,
						bankAccountId: "bacc_1",
						counterpartyId: "cpty_1",
						amount: 1n,
						description: "payout",
						idempotencyKey: "key",
					},
					fetcher,
				),
			).rejects.toThrow("sandbox");
			await expect(
				getAchTransfer(apiKey as string, "acht_1", fetcher),
			).rejects.toThrow("sandbox");
			expect(fetcher).not.toHaveBeenCalled();
		},
	);

	it("does not invent a return code for missing or conflicting details", async () => {
		for (const return_details of [
			[],
			[{ return_code: "R01" }, { return_code: "R02" }],
		]) {
			const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
				new Response(
					JSON.stringify({
						id: "acht_1",
						status: "returned",
						return_details,
					}),
				),
			);
			expect(await getAchTransfer("test_key", "acht_1", fetcher)).toEqual({
				id: "acht_1",
				status: "returned",
				...(return_details.length ? { returnEvidenceConflicting: true } : {}),
			});
		}
	});

	it("backs off on rate limiting and retains the idempotency key", async () => {
		vi.useFakeTimers();
		try {
			const fetcher = vi
				.fn<typeof fetch>()
				.mockResolvedValueOnce(new Response("{}", { status: 429 }))
				.mockResolvedValueOnce(
					new Response(JSON.stringify({ id: "acht_1", status: "initiated" })),
				);
			const request = createAchTransfer(
				{
					apiKey: "test_key",
					bankAccountId: "bacc_1",
					counterpartyId: "cpty_1",
					amount: 1n,
					description: "payout",
					idempotencyKey: "same-key",
				},
				fetcher,
			);
			await vi.runAllTimersAsync();
			await request;
			expect(fetcher).toHaveBeenCalledTimes(2);
			expect(
				fetcher.mock.calls.map(([, init]) =>
					new Headers(init?.headers).get("Idempotency-Key"),
				),
			).toEqual(["same-key", "same-key"]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("stops after five rate-limit retries", async () => {
		vi.useFakeTimers();
		try {
			const fetcher = vi
				.fn<typeof fetch>()
				.mockImplementation(async () => new Response("{}", { status: 429 }));
			const result = getAchTransfer("test_key", "acht_1", fetcher).catch(
				(error: unknown) => error,
			);
			await vi.runAllTimersAsync();
			expect(await result).toMatchObject({ status: 429 });
			expect(fetcher).toHaveBeenCalledTimes(6);
		} finally {
			vi.useRealTimers();
		}
	});
	it("submits an idempotent ACH credit in minor units", async () => {
		const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
			new Response(JSON.stringify({ id: "acht_demo", status: "initiated" }), {
				status: 201,
				headers: { "content-type": "application/json" },
			}),
		);

		const transfer = await createAchTransfer(
			{
				apiKey: "test_column_key",
				bankAccountId: "bacc_demo",
				counterpartyId: "cpty_demo",
				amount: 12500n,
				description: "Job payout demo",
				idempotencyKey: "attempt-key-1",
			},
			fetcher,
		);

		expect(fetcher).toHaveBeenCalledOnce();
		const [url, request] = fetcher.mock.calls[0] ?? [];
		expect(url).toBe("https://api.column.com/transfers/ach");
		expect(request?.method).toBe("POST");
		expect(new Headers(request?.headers).get("idempotency-key")).toBe(
			"attempt-key-1",
		);
		expect(new Headers(request?.headers).get("authorization")).toBe(
			`Basic ${Buffer.from(":test_column_key").toString("base64")}`,
		);
		expect(request?.body).toBeInstanceOf(URLSearchParams);
		expect(transfer).toEqual({ id: "acht_demo", status: "initiated" });
	});

	it("surfaces Column's rejection without losing the response detail", async () => {
		const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
			new Response(JSON.stringify({ message: "Counterparty is invalid." }), {
				status: 422,
				headers: { "content-type": "application/json" },
			}),
		);

		await expect(
			createAchTransfer(
				{
					apiKey: "test_column_key",
					bankAccountId: "bacc_demo",
					counterpartyId: "cpty_missing",
					amount: 12500n,
					description: "Job payout demo",
					idempotencyKey: "attempt-key-2",
				},
				fetcher,
			),
		).rejects.toThrow("Counterparty is invalid.");
	});

	it("reads transfer state using the Column transfer ID", async () => {
		const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
			new Response(
				JSON.stringify({
					id: "acht_demo",
					status: "returned",
					return_details: [{ return_code: "R01" }],
				}),
				{
					status: 200,
					headers: { "content-type": "application/json" },
				},
			),
		);

		const transfer = await getAchTransfer(
			"test_column_key",
			"acht_demo",
			fetcher,
		);

		expect(fetcher).toHaveBeenCalledWith(
			"https://api.column.com/transfers/ach/acht_demo",
			expect.objectContaining({ method: "GET" }),
		);
		expect(transfer).toEqual({
			id: "acht_demo",
			status: "returned",
			returnCode: "R01",
		});
	});
});
