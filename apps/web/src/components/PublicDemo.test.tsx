// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { PublicDemo } from "./PublicDemo";

describe("public synthetic demo", () => {
	it("compares receiving IDs independently of the daily totals", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		const container = document.createElement("div");
		const root = createRoot(container);
		try {
			await act(async () => root.render(<PublicDemo />));
			const section = container.querySelector("#receiving-number-demo");
			const select = section?.querySelector("select");
			if (!section || !select) throw new Error("Missing receiving-number demo");
			const check = (first: string, second: string) => {
				expect(section.querySelector("output")?.textContent).toBe(
					"All 17 daily totals agree",
				);
				expect(
					[...section.querySelectorAll("strong")].map(
						(item) => item.textContent,
					),
				).toEqual([first, second]);
			};
			check("Match", "Match");
			for (const [scenario, first, second] of [
				["swapped", "Conflict", "Conflict"],
				["repeated", "Match", "Conflict"],
				["shared", "Match", "Match"],
				["missing-reference", "Match", "Unverified"],
				["missing", "Match", "Unverified"],
				["unknown", "Match", "Unverified"],
				["ambiguous", "Match", "Unverified"],
				["incomplete", "Match", "Unverified"],
			] as const) {
				await act(async () => {
					select.value = scenario;
					select.dispatchEvent(new Event("change", { bubbles: true }));
				});
				check(first, second);
			}
			expect(fetchSpy).not.toHaveBeenCalled();
		} finally {
			await act(async () => root.unmount());
			fetchSpy.mockRestore();
			vi.unstubAllGlobals();
		}
	});

	it("shows and repairs a missing synthetic ledger entry without sending a payment", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		const container = document.createElement("div");
		const root = createRoot(container);
		const button = (label: string) => {
			const found = [...container.querySelectorAll("button")].find(
				(item) => item.textContent === label,
			);
			if (!found) throw new Error(`Missing button ${label}`);
			return found;
		};
		try {
			await act(async () => root.render(<PublicDemo />));
			await act(async () => button("Approve job").click());
			await act(async () => button("Simulate missing ledger").click());
			expect(container.textContent).toContain(
				"local settlement journal is missing",
			);
			expect(container.textContent).toContain(
				"Bank cash $1,000.00 · reserved $0.00 · contractor payable $90.00",
			);
			await act(async () => button("Repair synthetic ledger").click());
			expect(container.textContent).toContain(
				"Bank cash $910.00 · reserved $0.00 · contractor payable $0.00",
			);
			expect(container.textContent).toContain(
				"Synthetic ledger repaired from fixture report",
			);
			expect(fetchSpy).not.toHaveBeenCalled();
		} finally {
			await act(async () => root.unmount());
			fetchSpy.mockRestore();
			vi.unstubAllGlobals();
		}
	});
	it("keeps each mounted session separate", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		const first = document.createElement("div");
		const second = document.createElement("div");
		const rootA = createRoot(first);
		const rootB = createRoot(second);
		try {
			await act(async () => {
				rootA.render(<PublicDemo />);
				rootB.render(<PublicDemo />);
			});
			const approve = [...first.querySelectorAll("button")].find(
				(item) => item.textContent === "Approve job",
			);
			if (!approve) throw new Error("Missing approval control");
			await act(async () => approve.click());
			expect(first.textContent).toContain("contractor payable is ready");
			expect(second.textContent).toContain("Draft job");
		} finally {
			await act(async () => {
				rootA.unmount();
				rootB.unmount();
			});
			vi.unstubAllGlobals();
		}
	});
	it("models lost response, recovery, late return, and retry without a network request", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		const container = document.createElement("div");
		const root = createRoot(container);
		const button = (label: string) => {
			const found = [...container.querySelectorAll("button")].find(
				(item) => item.textContent === label,
			);
			if (!found) throw new Error(`Missing button ${label}`);
			return found;
		};
		try {
			await act(async () => root.render(<PublicDemo />));
			expect(button("Recover same attempt").disabled).toBe(true);
			for (const label of [
				"Approve job",
				"Simulate lost response",
				"Recover same attempt",
				"Simulate late return",
			]) {
				await act(async () => button(label).click());
			}
			expect(container.textContent).toContain("payable is due again");
			await act(async () => button("Retry returned payable").click());
			expect(container.textContent).toContain("Attempt 2");
			expect(container.querySelector('input[type="file"]')).toBeNull();
			expect(fetchSpy).not.toHaveBeenCalled();
		} finally {
			await act(async () => root.unmount());
			fetchSpy.mockRestore();
			vi.unstubAllGlobals();
		}
	});
});
