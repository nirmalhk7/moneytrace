// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { FundingReserveDemo } from "./FundingReserveDemo";

describe("synthetic funding and reserve demo", () => {
	it("blocks pending and returned funding, and shows a hold and cancellation", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		const button = (label: string) => {
			const found = [...container.querySelectorAll("button")].find(
				(item) => item.textContent === label,
			);
			if (!found) throw new Error(`Missing button ${label}`);
			return found;
		};
		try {
			await act(async () => root.render(<FundingReserveDemo />));
			expect(button("Simulate $70 payout").disabled).toBe(true);
			await act(async () => button("Funds available").click());
			expect(button("Simulate $70 payout").disabled).toBe(false);
			await act(async () => button("Simulate $20 hold").click());
			expect(container.textContent).toContain("Holding: $20.00");
			await act(async () => button("Cancel hold").click());
			expect(container.textContent).toContain("Available: $100.00");
			await act(async () => button("Simulate $70 payout").click());
			expect(container.textContent).toContain("Simulated payout: $70.00");
			await act(async () => button("Debit returned").click());
			expect(button("Simulate $70 payout").disabled).toBe(true);
		} finally {
			await act(async () => root.unmount());
			container.remove();
			vi.unstubAllGlobals();
		}
	});
});
