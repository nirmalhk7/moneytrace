// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { PublicDemo } from "./PublicDemo";

describe("synthetic batch queue", () => {
	it("reconciles mixed outcomes and a retry without repeating settled items or calling a provider", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		const container = document.createElement("div");
		const root = createRoot(container);
		try {
			await act(async () => root.render(<PublicDemo />));
			const batch = container.querySelector<HTMLElement>(
				'[aria-labelledby="synthetic-batch-title"]',
			);
			if (!batch) throw new Error("Batch queue missing from public entry");
			const select = (name: string) =>
				batch.querySelector<HTMLInputElement>(
					`[aria-label="Select payable ${name}"]`,
				) as HTMLInputElement;
			const outcome = batch.querySelector<HTMLSelectElement>(
				'[aria-label="Outcome for payable B"]',
			) as HTMLSelectElement;
			const submit = batch.querySelector<HTMLButtonElement>(
				"button.button",
			) as HTMLButtonElement;
			await act(async () => {
				select("A").click();
				select("B").click();
			});
			await act(async () => {
				outcome.value = "returned";
				outcome.dispatchEvent(new Event("change", { bubbles: true }));
			});
			await act(async () => submit.click());
			expect(container.textContent).toContain(
				"Cash $910 · payable $100 · transit $0 · unallocated $810",
			);
			expect(container.textContent).toContain(
				"Journal debits $300 · credits $300 · cash change $-90 · report change $-90 · reconciled",
			);
			expect(select("A").disabled).toBe(true);
			expect(select("C").disabled).toBe(false);
			expect(submit.disabled).toBe(true);
			const retry = [...batch.querySelectorAll("button")].find(
				(button) => button.textContent === "Retry B",
			) as HTMLButtonElement;
			await act(async () => retry.click());
			await act(async () => {
				outcome.value = "settled";
				outcome.dispatchEvent(new Event("change", { bubbles: true }));
				select("B").click();
			});
			await act(async () => submit.click());
			expect(container.textContent).toContain(
				"Cash $850 · payable $40 · transit $0 · unallocated $810",
			);
			expect(container.textContent).toContain(
				"Journal debits $420 · credits $420 · cash change $-150 · report change $-150 · reconciled",
			);
			expect(fetchSpy).not.toHaveBeenCalled();
		} finally {
			await act(async () => root.unmount());
			fetchSpy.mockRestore();
			vi.unstubAllGlobals();
		}
	});
});
