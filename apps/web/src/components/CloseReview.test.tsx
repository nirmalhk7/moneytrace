// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { closeFixture } from "../lib/close-fixture";
import { closeText, reviewClose } from "../lib/close-review";
import * as download from "../lib/download";
import { PublicDemo } from "./PublicDemo";

it("investigates and exports a daily exception from the public entry without fetching", async () => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	const fetchSpy = vi.spyOn(globalThis, "fetch");
	const save = vi.spyOn(download, "downloadJson").mockImplementation(() => {});
	const container = document.createElement("div");
	const root = createRoot(container);
	try {
		await act(async () => root.render(<PublicDemo />));
		const section = container.querySelector(".close-review");
		if (!section) throw Error("Missing daily review");
		const click = async (label: string) => {
			const button = [...section.querySelectorAll("button")].find(
				(item) => item.textContent === label,
			);
			if (!button) throw Error(label);
			await act(async () => button.click());
		};
		await click("Run close review");
		expect(section.textContent).toContain("1 of 2 accounts need review");
		await click("Download close evidence");
		const saved = save.mock.calls[0]?.[1];
		expect(reviewClose(JSON.stringify(saved))).toEqual(saved);
		await click("Review incoming receipts");
		await click("Run close review");
		expect(section.textContent).toContain("Alder · $115.00");
		expect(section.textContent).toContain("2 in suspense");
		const form = section.querySelectorAll("form")[2];
		const note = form?.querySelector("input");
		if (!form || !note) throw Error("No receipt form");
		note.value = "Check number assignment";
		await act(async () => form.requestSubmit());
		await click("Download close evidence");
		const reviewed = reviewClose(JSON.stringify(save.mock.calls[1]?.[1]));
		expect(reviewed.history).toEqual([
			{ transfer: "acht_3", decision: "wait", note: "Check number assignment" },
		]);
		expect(reviewed.payoutAuthorized).toBe(false);
		await click("Load March 9 return");
		await click("Compare both days");
		expect(section.textContent).toContain("Alder · $55.00");
		expect(section.textContent).toContain("acht_1 · Returned");
		expect(section.textContent).toContain(
			"Prior note · wait · Check number assignment",
		);
		await click("Download close evidence");
		const paired = reviewClose(JSON.stringify(save.mock.calls[2]?.[1]));
		expect(paired.prior).toEqual(reviewed);
		expect(paired.payoutAuthorized).toBe(false);
		await click("Load March 8 correction");
		await click("Recompute both days");
		expect(section.textContent).toContain("Alder · $115.00 → $145.00");
		expect(section.textContent).toContain("Alder · $55.00 → $85.00");
		expect(section.textContent).toContain("acht_5 · Suspense → Attributed");
		await click("Download close evidence");
		const corrected = reviewClose(JSON.stringify(save.mock.calls[3]?.[1]));
		expect(corrected.revision?.original).toEqual(paired);
		await click("Return to original review");
		expect(section.textContent).toContain("Alder · $55.00");
		const editor = section.querySelector("textarea");
		if (!editor) throw Error("Missing packet editor");
		const runPacket = async (text: string) => {
			editor.select();
			const paste = new Event("paste", { bubbles: true, cancelable: true });
			Object.defineProperty(paste, "clipboardData", {
				value: { getData: () => text },
			});
			await act(async () => {
				editor.dispatchEvent(paste);
			});
			expect(paste.defaultPrevented).toBe(true);
			await click("Run close review");
		};
		await runPacket(JSON.stringify(corrected));
		expect(section.textContent).toContain("Alder · $55.00 → $85.00");
		const quiet = closeFixture("omitted");
		Object.assign(quiet.today.rows[0] ?? {}, {
			transaction_count: "0",
			available_balance_credit: "0",
			available_balance_debit: "0",
		});
		const directory = closeFixture("receipts").registry;
		if (!directory) throw Error("Missing fixture directory");
		const empty = { ...directory, numbers: [], references: [] };
		for (const registry of [
			{ ...empty, platform_id: "foreign_secret" },
			{ ...empty, day: "2099-12-31" },
			{ ...empty, zone: "UTC" },
			{ ...empty, coverage: "partial" },
			{ ...empty, coverage: undefined },
			{ ...empty, numbers: undefined },
			null,
		]) {
			await runPacket(
				JSON.stringify({
					version: reviewed.version,
					inputs: { ...quiet, registry },
				}),
			);
			expect(section.textContent).toContain("0 of 2 accounts need review");
			expect(section.textContent).toContain(
				"Receiving directory ignored for 2026-03-08",
			);
			expect(section.querySelector(".close-issue")?.textContent).not.toMatch(
				/foreign_secret|2099-12-31/,
			);
			expect(section.querySelector('[aria-label="Receipt review"]')).toBeNull();
		}
		await click("Download close evidence");
		const quietExport = save.mock.calls.at(-1)?.[1];
		await runPacket(JSON.stringify(quietExport));
		expect(section.textContent).toContain(
			"Receiving directory ignored for 2026-03-08",
		);
		for (const registry of [undefined, empty]) {
			await runPacket(closeText(registry ? { ...quiet, registry } : quiet));
			expect(section.textContent).not.toContain("Receiving directory ignored");
		}
		await click("Truncated file");
		expect(section.textContent).not.toContain("Download close evidence");
		await click("Run close review");
		expect(section.querySelector('[role="alert"]')?.textContent).toContain(
			"row count",
		);
		expect(fetchSpy).not.toHaveBeenCalled();
	} finally {
		await act(async () => root.unmount());
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	}
});
