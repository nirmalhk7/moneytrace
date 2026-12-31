// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { FailureLabPanel } from "./FailureLabPanel";

describe("failure lab", () => {
	it("shows an error for incomplete replay evidence", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Response.json({ evidence: {} })),
		);
		const container = document.createElement("div");
		const root = createRoot(container);
		try {
			await act(async () => root.render(<FailureLabPanel enabled />));
			const button = [...container.querySelectorAll("button")].find((item) =>
				item.textContent?.includes("Lose a payout response"),
			);
			if (!button) throw new Error("Missing scenario");
			await act(async () => button.click());
			expect(container.textContent).toContain("Replay evidence is incomplete");
			expect(container.textContent).toContain("Can you break this payout?");
		} finally {
			await act(async () => root.unmount());
			vi.unstubAllGlobals();
		}
	});
});
