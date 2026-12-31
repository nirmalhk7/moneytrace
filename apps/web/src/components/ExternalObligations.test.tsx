// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { ExternalObligations } from "./ExternalObligations";

describe("exception case history", () => {
	it("shows saved wait and escalation dispositions when reopened", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		const fetcher = vi.fn(async (url: string) =>
			Response.json(
				url.startsWith("/api/external-obligations")
					? {
							obligations: [
								{
									source: "synthetic",
									externalId: "case",
									bankAccountId: "bacc",
									beneficiaryReference: "recipient",
									amountMinor: "30000",
								},
							],
						}
					: {
							evidence: [
								{
									reportId: "aggregate-report",
									rowNumber: 1,
									bankAccountId: "bacc",
									transferId: "acht-demo",
									amountMinor: "-30000",
									accountMatches: true,
									otherCaseCount: 2,
									otherCases: [
										{ source: "another-source", externalId: "case" },
										{ source: "synthetic", externalId: "split-case" },
									],
								},
							],
							dispositions: [
								{
									decision: "wait",
									note: "Awaiting report",
									createdAt: "2026-01-01T00:00:00Z",
								},
								{
									decision: "escalate",
									note: "Account conflict",
									createdAt: "2026-01-02T00:00:00Z",
								},
							],
						},
			),
		);
		vi.stubGlobal("fetch", fetcher);
		const container = document.createElement("div");
		const root = createRoot(container);
		try {
			await act(async () => root.render(<ExternalObligations />));
			const detail = [...container.querySelectorAll("details")].find((node) =>
				node.querySelector("summary")?.textContent?.includes("Unresolved"),
			);
			if (!detail) throw new Error("Missing case");
			await act(async () => {
				detail.open = true;
				detail.dispatchEvent(new Event("toggle"));
			});
			expect(container.textContent).toContain("Wait for evidence");
			expect(container.textContent).toContain("Awaiting report");
			expect(container.textContent).toContain("Account matches");
			expect(container.textContent).toContain("Cited by 2 other cases");
			expect(container.textContent).toContain("another-source · case");
			expect(container.textContent).toContain("synthetic · split-case");
			expect(container.textContent).toContain("Escalate");
			expect(container.textContent).toContain("Account conflict");
			await act(async () => {
				detail.open = false;
				detail.dispatchEvent(new Event("toggle"));
				detail.open = true;
				detail.dispatchEvent(new Event("toggle"));
			});
			expect(container.textContent).toContain("Disposition history");
			expect(container.textContent).toContain("No payout is authorized");
			expect(
				fetcher.mock.calls.filter(([url]) => url.includes("/export")).length,
			).toBeGreaterThanOrEqual(2);
		} finally {
			await act(async () => root.unmount());
			vi.unstubAllGlobals();
		}
	});
});
