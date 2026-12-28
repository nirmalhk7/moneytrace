// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { ReconciliationPanel } from "./ReconciliationPanel";

it("keeps evidence ordered and offers repair only for a single matching row", async () => {
	const rows = ["repeat", "single", null, "repeat"].map((transactionId, i) => ({
		reportId: "report",
		rowNumber: i + 1,
		transactionId,
		transactionType: "ach.outgoing_transfer.settled",
		amountMinor: "-500",
		bankAccountId: `account-${i}`,
		effectiveAt: "2026-10-27T16:10:00Z",
	}));
	const findings = ["repeat", "absent", "single"].map((transactionId) => ({
		transactionId,
		classification: "missing_ledger_entry",
	}));
	const container = document.createElement("div");
	const root = createRoot(container);
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.stubGlobal("fetch", async () =>
		Response.json({ reports: [], rows, findings }),
	);
	try {
		await act(async () => root.render(<ReconciliationPanel />));
		const rendered = container.querySelectorAll("tbody tr");
		expect(rendered[0]?.textContent).toMatch(/account-0.*account-3/);
		expect(rendered[1]?.textContent).toContain("Expected payout absent");
		expect(rendered[2]?.textContent).toContain("account-1");
		expect(container.textContent).not.toContain("account-2");
		expect(container.querySelectorAll("tbody button")).toHaveLength(1);
		expect(rendered[2]?.querySelector("button")?.textContent).toContain(
			"Repair",
		);
	} finally {
		await act(async () => root.unmount());
		vi.unstubAllGlobals();
	}
});
