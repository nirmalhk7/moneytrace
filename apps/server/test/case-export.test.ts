import type { PoolClient } from "pg";
import { expect, it, vi } from "vitest";
import { buildApp } from "../src/app";
import { createIsolatedTestPool } from "./test-pool";

const url =
	"/api/exception-cases/export?source=synthetic&externalId=correction";

async function waitForDispositionRead(writer: PoolClient) {
	await vi.waitFor(
		async () => {
			const waiting = await writer.query(
				`SELECT 1 FROM pg_locks WHERE relation='case_dispositions'::regclass
			 AND mode='AccessShareLock' AND NOT granted`,
			);
			expect(waiting.rowCount).toBe(1);
		},
		{ timeout: 3000 },
	);
}

it("exports a single snapshot across a concurrent correction and its note", async () => {
	const { pool, cleanup } = await createIsolatedTestPool({ max: 2 });
	const app = buildApp(pool, { bankMode: "replay" });
	try {
		await app.ready();
		await pool.query(`INSERT INTO external_obligations
			(source,external_id,bank_account_id,beneficiary_reference,amount_minor,currency)
			VALUES ('synthetic','correction','bacc_test','demo',9000,'USD');
			INSERT INTO settlement_reports (report_id,row_number,bank_account_id,transfer_id,transaction_type,effective_at,amount_minor,payload)
			VALUES ('return',1,'bacc_test','acht_test','ach.outgoing_transfer.returned',now(),9000,'{}')`);
		const writer = await pool.connect();
		try {
			await writer.query("BEGIN");
			await writer.query(
				"LOCK TABLE case_dispositions IN ACCESS EXCLUSIVE MODE",
			);
			const reading = app.inject(url).then((response) => response.json());
			await waitForDispositionRead(writer);
			await writer.query(`INSERT INTO case_evidence_links (source,external_id,report_id,row_number,snapshot)
				SELECT 'synthetic','correction',report_id,row_number,to_jsonb(sr) FROM settlement_reports sr;
				INSERT INTO case_dispositions (source,external_id,decision,note)
				VALUES ('synthetic','correction','wait','Correction row is linked')`);
			await writer.query("COMMIT");
			expect(await reading).toMatchObject({ evidence: [], dispositions: [] });
			const next = await app.inject(url);
			expect(next.json()).toMatchObject({
				evidence: [{ reportId: "return", rowNumber: 1 }],
				dispositions: [{ note: "Correction row is linked" }],
				payoutAuthorized: false,
				status: "unresolved",
			});
		} finally {
			await writer.query("ROLLBACK");
			writer.release();
		}
	} finally {
		await app.close();
		await cleanup();
	}
});

it("releases the reader after cancellation, a missing case and a retry", async () => {
	const { pool, cleanup } = await createIsolatedTestPool({ max: 2 });
	const app = buildApp(pool, { bankMode: "replay" });
	try {
		await app.ready();
		const writer = await pool.connect();
		try {
			await writer.query("BEGIN");
			await writer.query(
				"LOCK TABLE external_obligations IN ACCESS EXCLUSIVE MODE",
			);
			await pool.query("SET statement_timeout = '200ms'");
			const cancelled = await app.inject(url);
			expect(cancelled.json().error).toContain("statement timeout");
			expect(cancelled.json()).not.toHaveProperty("evidence");
			await writer.query("ROLLBACK");
			await pool.query("RESET statement_timeout");
			expect((await app.inject(url)).statusCode).toBe(404);
			expect(pool.idleCount).toBe(1);
			const imported = await app.inject({
				method: "POST",
				url: "/api/external-obligations",
				payload: {
					source: "synthetic",
					externalId: "correction",
					bankAccountId: "bacc_test",
					beneficiaryReference: "demo",
					amountMinor: "9000",
					currency: "USD",
				},
			});
			expect(imported.statusCode).toBe(201);
			expect((await app.inject(url)).json()).toMatchObject({
				evidence: [],
				payoutAuthorized: false,
			});
		} finally {
			await writer.query("ROLLBACK");
			writer.release();
		}
	} finally {
		await app.close();
		await cleanup();
	}
});

it("discards a broken reader without hiding the original export error", async () => {
	const { pool, cleanup } = await createIsolatedTestPool({ max: 1 });
	const app = buildApp(pool, { bankMode: "replay" });
	try {
		await app.ready();
		const reader = await pool.connect();
		const query = reader.query.bind(reader);
		reader.query = (async (sql: string) => {
			if (sql.startsWith("BEGIN")) return query(sql);
			if (sql === "ROLLBACK") throw new Error("Rollback unavailable");
			throw new Error("Interrupted case read");
		}) as PoolClient["query"];
		reader.release();
		const response = await app.inject(url);
		expect(response.json()).toEqual({ error: "Interrupted case read" });
		expect(pool.totalCount).toBe(0);
		expect((await app.inject(url)).statusCode).toBe(404);
	} finally {
		await app.close();
		await cleanup();
	}
});
