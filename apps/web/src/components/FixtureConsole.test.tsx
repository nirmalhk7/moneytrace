// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { FixtureJobConsole } from "./FixtureJobConsole";
import { SyntheticRepairLab } from "./SyntheticRepairLab";

function findButton(container: HTMLElement, label: string): HTMLButtonElement {
	const found = [...container.querySelectorAll("button")].find(
		(item) => item.textContent === label,
	);
	if (!found) throw new Error(`Missing button ${label}`);
	return found;
}

describe("browser-only fixture console", () => {
	it("validates an editable split, requires a fixture mapping, and retries a modeled return", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		const container = document.createElement("div");
		const root = createRoot(container);
		try {
			await act(async () => root.render(<FixtureJobConsole />));
			const input = [...container.querySelectorAll("label")]
				.find((item) => item.textContent?.includes("Contractor allocation"))
				?.querySelector("input");
			if (!input) throw new Error("Missing allocation input");
			const setter = Object.getOwnPropertyDescriptor(
				HTMLInputElement.prototype,
				"value",
			)?.set;
			await act(async () => {
				setter?.call(input, "80");
				input.dispatchEvent(new Event("input", { bubbles: true }));
			});
			await act(async () =>
				findButton(container, "Create synthetic draft").click(),
			);
			expect(container.textContent).toContain("gross must equal fee plus");
			await act(async () => {
				setter?.call(input, "90");
				input.dispatchEvent(new Event("input", { bubbles: true }));
			});
			await act(async () =>
				findButton(container, "Create synthetic draft").click(),
			);
			await act(async () =>
				findButton(container, "Approve synthetic draft").click(),
			);
			const selection = container.querySelector<HTMLInputElement>(
				'input[type="checkbox"]',
			);
			if (!selection) throw new Error("Missing fixture selection");
			await act(async () => selection.click());
			expect(findButton(container, "Simulate selected return").disabled).toBe(
				true,
			);
			await act(async () =>
				findButton(container, "Map fixture counterparty").click(),
			);
			await act(async () =>
				findButton(container, "Simulate selected return").click(),
			);
			expect(container.textContent).toContain("payable $90 · returned");
			await act(async () =>
				findButton(container, "Retry fixture payable").click(),
			);
			expect(container.textContent).toContain("payable $90 · due");
			expect(fetchSpy).not.toHaveBeenCalled();
		} finally {
			await act(async () => root.unmount());
			fetchSpy.mockRestore();
			vi.unstubAllGlobals();
		}
	});

	it("retains only a synthetic repair phase in the current tab and does not repair twice", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		const data = new Map<string, string>();
		vi.stubGlobal("sessionStorage", {
			getItem: (key: string) => data.get(key) ?? null,
			setItem: (key: string, value: string) => data.set(key, value),
		});
		const container = document.createElement("div");
		let root = createRoot(container);
		try {
			await act(async () => root.render(<SyntheticRepairLab />));
			await act(async () =>
				findButton(container, "Load synthetic report").click(),
			);
			await act(async () =>
				findButton(container, "Repair fixture journal").click(),
			);
			expect(findButton(container, "Repair fixture journal").disabled).toBe(
				true,
			);
			await act(async () => root.unmount());
			root = createRoot(container);
			await act(async () => root.render(<SyntheticRepairLab />));
			expect(container.textContent).toContain("Fixture journal repaired once");
			expect(findButton(container, "Repair fixture journal").disabled).toBe(
				true,
			);
		} finally {
			await act(async () => root.unmount());
			vi.unstubAllGlobals();
		}
	});
});
