// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { HeldAchDemo } from "./HeldAchDemo";

describe("synthetic held ACH credit", () => {
	it("reserves, clears, and cancels only in browser state", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		const container = document.createElement("div");
		const root = createRoot(container);
		const button = (label: string) => {
			const found = [...container.querySelectorAll("button")].find(
				(item) => item.textContent === label,
			);
			if (!found) throw new Error(`Missing ${label}`);
			return found;
		};
		try {
			await act(async () => root.render(<HeldAchDemo />));
			expect(button("Clear synthetic hold").disabled).toBe(true);
			await act(async () => button("Create synthetic hold").click());
			expect(container.textContent).toContain(
				"Available: $60.00 · Holding: $40.00",
			);
			await act(async () => button("Cancel synthetic hold").click());
			expect(container.textContent).toContain(
				"Available: $100.00 · Holding: $0.00",
			);
			await act(async () => button("Reset held ACH").click());
			await act(async () => button("Create synthetic hold").click());
			await act(async () => button("Clear synthetic hold").click());
			expect(container.textContent).toContain(
				"State: initiated · Available: $60.00 · Holding: $0.00",
			);
			expect(fetchSpy).not.toHaveBeenCalled();
		} finally {
			await act(async () => root.unmount());
			fetchSpy.mockRestore();
			vi.unstubAllGlobals();
		}
	});
});
