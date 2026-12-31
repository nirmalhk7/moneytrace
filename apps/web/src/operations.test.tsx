// @vitest-environment jsdom

import { act } from "react";
import type { Root } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { Obligation, Overview } from "./types";

const mounted = vi.hoisted(() => ({ root: undefined as Root | undefined }));

vi.mock("react-dom/client", async (importOriginal) => {
	const client = await importOriginal<typeof import("react-dom/client")>();
	return {
		...client,
		createRoot(container: HTMLElement) {
			mounted.root = client.createRoot(container);
			return mounted.root;
		},
	};
});

const due: Obligation = {
	id: "due-obligation",
	jobId: "fixture-job",
	jobTitle: "Fixture job",
	contractorId: "contractor_demo",
	contractorName: "Demo Contractor",
	amount: "9000",
	status: "due",
	createdAt: "2026-10-27T16:00:00Z",
	latestAttemptId: null,
	latestAttemptStatus: null,
	latestError: null,
};

const overview: Overview = {
	balances: {
		bankCash: "1000000",
		availableCash: "1000000",
		unallocatedFunds: "1000000",
		outstandingPayables: "9000",
		moneyInTransit: "0",
	},
	bankMode: "replay",
	contractors: [
		{
			id: due.contractorId,
			name: due.contractorName,
			active: true,
			columnCounterpartyId: null,
		},
	],
	jobs: [],
	obligations: [due],
	batches: [],
};

function input(id: string): HTMLInputElement {
	const element = document.querySelector<HTMLInputElement>(`#${id}`);
	if (!element) throw new Error(`Missing input ${id}`);
	return element;
}

function button(label: string): HTMLButtonElement {
	const button = Array.from(document.querySelectorAll("button")).find((item) =>
		item.textContent?.includes(label),
	);
	if (!button) throw new Error(`Missing button ${label}`);
	return button;
}

async function fill(field: HTMLInputElement, value: string): Promise<void> {
	const setValue = Object.getOwnPropertyDescriptor(
		HTMLInputElement.prototype,
		"value",
	)?.set;
	await act(async () => {
		setValue?.call(field, value);
		field.dispatchEvent(new Event("input", { bubbles: true }));
	});
}

describe("operations console", () => {
	let rejectDraft = true;

	beforeAll(async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				switch (url) {
					case "/api/overview":
						return Response.json(overview);
					case "/api/reconciliation":
						return Response.json({ reports: [], rows: [], findings: [] });
					case "/api/jobs":
						return rejectDraft
							? Response.json(
									{ error: "The draft could not be saved." },
									{ status: 400 },
								)
							: Response.json({}, { status: 201 });
					case "/api/replay/lost-response":
						overview.obligations = [
							{
								...due,
								status: "in_progress",
								latestAttemptId: "fixture-attempt",
								latestAttemptStatus: "unknown",
							},
						];
						return Response.json({}, { status: 201 });
					case "/api/payout-batches/fixture-batch/sync":
						return Response.json({ settled: 0, returned: 0, pending: 0 });
					case "/api/jobs/fixture-older-job/approve":
						overview.jobs = overview.jobs.map((job) =>
							job.id === "fixture-older-job"
								? { ...job, status: "approved" }
								: job,
						);
						return Response.json({});
					default:
						throw new Error(`Unexpected request to ${url}`);
				}
			}),
		);
		document.body.innerHTML = '<div id="root"></div>';
		await act(async () => {
			await import("./main");
		});
	});

	afterAll(async () => {
		await act(async () => mounted.root?.unmount());
		vi.unstubAllGlobals();
	});

	it("keeps an unsuccessful draft and resets the form after a successful retry", async () => {
		await fill(input("job-title"), "Replace fixture");
		await fill(input("gross"), "100");
		await fill(input("platform-fee"), "10");
		await fill(input("allocation-0"), "90");

		await act(async () => button("Save as draft").click());
		expect(document.querySelector('[role="alert"]')?.textContent).toContain(
			"The draft could not be saved.",
		);
		expect(input("job-title").value).toBe("Replace fixture");
		expect(input("gross").value).toBe("100");
		expect(input("platform-fee").value).toBe("10");
		expect(input("allocation-0").value).toBe("90");

		rejectDraft = false;
		await act(async () => button("Save as draft").click());
		expect(input("job-title").value).toBe("");
		expect(input("allocation-0").value).toBe("");
	});

	it("removes a selected payout after its state becomes unknown", async () => {
		const checkbox = document.querySelector<HTMLInputElement>(
			'input[aria-label="Select Demo Contractor payout for Fixture job"]',
		);
		await act(async () => checkbox?.click());
		expect(button("Submit").disabled).toBe(false);

		await act(async () => button("Lost response").click());
		expect(button("Recover same attempt")).toBeDefined();
		expect(button("Submit").disabled).toBe(true);
	});

	it("can sync an older settled batch while the bank still reports it as nonfinal", async () => {
		overview.bankMode = "column";
		overview.batches = [
			...Array.from({ length: 5 }, (_, index) => ({
				id: `newer-fixture-batch-${index}`,
				status: "completed",
				canSync: false,
				createdAt: due.createdAt,
				attempts: [],
			})),
			{
				id: "fixture-batch",
				status: "completed",
				canSync: true,
				createdAt: due.createdAt,
				attempts: [],
			},
		];
		await act(async () =>
			document
				.querySelector<HTMLButtonElement>('[aria-label="Refresh data"]')
				?.click(),
		);
		await act(async () => button("Sync Column").click());
		expect(document.body.textContent).toContain("Column sync:");
	});

	it("opens older drafts from View all and approves them", async () => {
		overview.jobs = Array.from({ length: 6 }, (_, index) => ({
			id: index === 5 ? "fixture-older-job" : `fixture-newer-job-${index}`,
			title: index === 5 ? "Older fixture draft" : `Newer fixture job ${index}`,
			status: "draft",
			gross: "100",
			platformFee: "0",
			createdAt: due.createdAt,
			allocations: [],
		}));
		await act(async () =>
			document
				.querySelector<HTMLButtonElement>('[aria-label="Refresh data"]')
				?.click(),
		);
		const viewAll = Array.from(document.querySelectorAll("a, button")).find(
			(item) => item.textContent?.includes("View all"),
		) as HTMLElement;
		await act(async () => viewAll.click());
		const oldDraft = Array.from(document.querySelectorAll(".job-row")).find(
			(row) => row.textContent?.includes("Older fixture draft"),
		);
		expect(oldDraft).toBeDefined();
		await act(async () => oldDraft?.querySelector("button")?.click());
		expect(oldDraft?.textContent).toContain("approved");
	});

	it("keeps the newest overview when an earlier poll finishes late", async () => {
		let finishOld: (value: Response) => void = () => {};
		const oldResponse = new Promise<Response>((resolve) => {
			finishOld = resolve;
		});
		const fetchMock = vi.mocked(fetch);
		fetchMock
			.mockImplementationOnce(() => oldResponse)
			.mockImplementationOnce(async () =>
				Response.json({
					...overview,
					balances: { ...overview.balances, availableCash: "22200" },
				}),
			);
		const refresh = document.querySelector<HTMLButtonElement>(
			'[aria-label="Refresh data"]',
		);
		await act(async () => refresh?.click());
		await act(async () => refresh?.click());
		expect(document.querySelector(".primary-summary output")?.textContent).toBe(
			"$222.00",
		);
		await act(async () =>
			finishOld(
				Response.json({
					...overview,
					balances: { ...overview.balances, availableCash: "11100" },
				}),
			),
		);
		expect(document.querySelector(".primary-summary output")?.textContent).toBe(
			"$222.00",
		);
	});

	it("retains the dashboard when an overview response is empty", async () => {
		vi.mocked(fetch).mockImplementationOnce(async () => Response.json({}));
		await act(async () =>
			document
				.querySelector<HTMLButtonElement>('[aria-label="Refresh data"]')
				?.click(),
		);
		expect(document.body.textContent).toContain(
			"Overview response is incomplete",
		);
		expect(document.querySelector(".primary-summary output")?.textContent).toBe(
			"$222.00",
		);
	});
});
