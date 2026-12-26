// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { AccountReportDemo } from "./AccountReportDemo";
import { BookHoldDemo } from "./BookHoldDemo";
import { InboundAchDemo } from "./InboundAchDemo";
import { SyntheticFailureLab } from "./SyntheticFailureLab";
import { SyntheticPreflight } from "./SyntheticPreflight";
import { TargetedReturnDemo } from "./TargetedReturnDemo";

describe("synthetic operator workflows", () => {
	it("models inbound outcomes, partial book clear, report differences, and targeted return evidence without network access", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		const container = document.createElement("div");
		const root = createRoot(container);
		const click = async (label: string) => {
			const button = [...container.querySelectorAll("button")].find(
				(item) => item.textContent === label,
			);
			if (!button || button.disabled)
				throw new Error(`Unavailable control: ${label}`);
			await act(async () => button.click());
		};
		try {
			await act(async () =>
				root.render(
					<>
						<InboundAchDemo />
						<BookHoldDemo />
						<AccountReportDemo />
						<SyntheticFailureLab />
						<SyntheticPreflight />
						<TargetedReturnDemo />
					</>,
				),
			);
			await click("Incoming debit");
			await click("Simulate processing");
			expect(container.textContent).toContain(
				"Modeled debit: settled · balance $70.00",
			);
			await click("Simulate return");
			expect(container.textContent).toContain(
				"Modeled debit: returned · balance $100.00",
			);
			await click("Incoming credit");
			await click("Simulate processing");
			expect(container.textContent).toContain(
				"Modeled credit: settled · balance $130.00",
			);
			await click("Hold $40");
			await click("Resize to $60");
			await click("Clear $35");
			expect(container.textContent).toContain(
				"Available $65.00 · Holding $0.00 · Modeled receiver $35.00",
			);
			await click("Hide return report row");
			expect(container.textContent).toContain("difference requires review");
			expect(container.textContent).toContain("locked unresolved");
			await click("Check fixture");
			expect(container.textContent).toContain("modeled check passes");
			const preflight =
				container.querySelector<HTMLSelectElement>("#preflight-fixture");
			if (!preflight) throw new Error("Missing preflight selector");
			await act(async () => {
				preflight.value = "unmapped";
				preflight.dispatchEvent(new Event("change", { bubbles: true }));
			});
			await click("Check fixture");
			expect(container.textContent).toContain("modeled payout blocked");
			await click("Late return");
			expect(container.textContent).toContain(
				"Targeted synthetic return evidence",
			);
			await click("Inspect fixture");
			expect(container.textContent).toContain(
				"acht_fixture_return · R02 · return evidence found",
			);
			const selector =
				container.querySelector<HTMLSelectElement>("#fixture-transfer");
			if (!selector) throw new Error("Missing fixture selector");
			await act(async () => {
				selector.value = "acht_fixture_missing";
				selector.dispatchEvent(new Event("change", { bubbles: true }));
			});
			await click("Inspect fixture");
			expect(container.textContent).toContain(
				"no return evidence in this fixture",
			);
			expect(fetchSpy).not.toHaveBeenCalled();
		} finally {
			await act(async () => root.unmount());
			fetchSpy.mockRestore();
			vi.unstubAllGlobals();
		}
	});
});
