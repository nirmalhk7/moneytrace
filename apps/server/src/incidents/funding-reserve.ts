import { randomUUID } from "node:crypto";
import { type JournalLine, createBalancedJournal } from "@money-trace/domain";
import { Pool, type PoolClient } from "pg";
import { migrate } from "../database/migrate";
import { approveJob, createDraftJob } from "../jobs/store";
import { createPayoutBatch } from "../payouts/store";
import { submitPayoutBatch } from "../payouts/submissions";

type PoolType = Pool;
type FundingKind = "pending" | "settled" | "returned";
type Snapshot = {
	label: string;
	bankCash: string;
	pending: string;
	holding: string;
	reserve: string;
	unallocated: string;
	pendingCustomer: string;
	payable: string;
	transit: string;
	fee: string;
	attempts: number;
	balanced: boolean;
};

const debit = (
	account: JournalLine["account"],
	amount: bigint,
): JournalLine => ({ account, debit: amount, credit: 0n });
const credit = (
	account: JournalLine["account"],
	amount: bigint,
): JournalLine => ({ account, debit: 0n, credit: amount });

async function writeJournal(
	client: PoolClient,
	sourceType: string,
	sourceId: string,
	lines: JournalLine[],
) {
	const journal = createBalancedJournal({ sourceType, sourceId, lines });
	const id = randomUUID();
	await client.query(
		"INSERT INTO ledger_journals (id, source_type, source_id) VALUES ($1,$2,$3)",
		[id, sourceType, sourceId],
	);
	for (const line of journal.lines)
		await client.query(
			"INSERT INTO ledger_entries (journal_id, account, debit_minor, credit_minor) VALUES ($1,$2,$3,$4)",
			[id, line.account, line.debit.toString(), line.credit.toString()],
		);
}

async function initialise(pool: PoolType) {
	await pool.query(
		"CREATE TABLE funding_lab_state (id TEXT PRIMARY KEY, state TEXT NOT NULL, amount BIGINT NOT NULL)",
	);
	await pool.query(
		"CREATE TABLE funding_lab_holds (id TEXT PRIMARY KEY, state TEXT NOT NULL, amount BIGINT NOT NULL)",
	);
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		await writeJournal(client, "lab_reset_opening", "opening", [
			debit("unallocated_customer_funds", 1000000n),
			credit("bank_cash", 1000000n),
		]);
		await client.query("COMMIT");
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	} finally {
		client.release();
	}
}

async function fundingEvent(
	pool: PoolType,
	eventId: string,
	kind: FundingKind,
) {
	const payload = {
		id: eventId,
		kind,
		transferId: "replay_funding_debit",
		account: "replay_funding_account",
		amount: 10000,
		currency: "USD",
	};
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		const inserted = await client.query(
			`INSERT INTO event_inbox (event_id,event_type,transfer_id,payload)
		 VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT (event_id) DO NOTHING`,
			[
				eventId,
				`synthetic.funding.${kind}`,
				payload.transferId,
				JSON.stringify(payload),
			],
		);
		if (!inserted.rowCount) {
			const previous = await client.query<{ same: boolean }>(
				"SELECT payload=$2::jsonb AS same FROM event_inbox WHERE event_id=$1",
				[eventId, JSON.stringify(payload)],
			);
			if (!previous.rows[0]?.same)
				throw new Error("Conflicting simulated event ID.");
			await client.query("COMMIT");
			return "duplicate";
		}
		await client.query("SELECT pg_advisory_xact_lock(hashtext('funding-lab'))");
		const current = await client.query<{ state: string }>(
			"SELECT state FROM funding_lab_state WHERE id=$1 FOR UPDATE",
			[payload.transferId],
		);
		const state = current.rows[0]?.state;
		if (kind === "pending" && !state) {
			await client.query(
				"INSERT INTO funding_lab_state (id,state,amount) VALUES ($1,'pending',10000)",
				[payload.transferId],
			);
			await writeJournal(client, "lab_debit_pending", payload.transferId, [
				debit("bank_pending", 10000n),
				credit("pending_customer_funds", 10000n),
			]);
		} else if (kind === "settled" && state === "pending") {
			await writeJournal(client, "lab_debit_settled", payload.transferId, [
				debit("bank_cash", 10000n),
				credit("bank_pending", 10000n),
				debit("pending_customer_funds", 10000n),
				credit("unallocated_customer_funds", 10000n),
			]);
			await client.query(
				"UPDATE funding_lab_state SET state='settled' WHERE id=$1",
				[payload.transferId],
			);
		} else if (kind === "returned" && state === "pending") {
			await writeJournal(client, "lab_debit_returned", payload.transferId, [
				debit("pending_customer_funds", 10000n),
				credit("bank_pending", 10000n),
			]);
			await client.query(
				"UPDATE funding_lab_state SET state='returned' WHERE id=$1",
				[payload.transferId],
			);
		} else {
			await client.query("COMMIT");
			return "ignored";
		}
		await client.query("COMMIT");
		return "applied";
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	} finally {
		client.release();
	}
}

async function bookHold(
	pool: PoolType,
	id: string,
	action: "hold" | "cancel" | "clear",
) {
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		await client.query(
			"SELECT pg_advisory_xact_lock(hashtext('money-trace:bank-cash'))",
		);
		const result = await client.query<{ state: string }>(
			"SELECT state FROM funding_lab_holds WHERE id=$1 FOR UPDATE",
			[id],
		);
		const state = result.rows[0]?.state;
		if (action === "hold") {
			if (state) throw new Error("Simulated hold already exists.");
			const cash = await client.query<{ value: string }>(
				"SELECT COALESCE(sum(debit_minor-credit_minor),0)::text AS value FROM ledger_entries WHERE account='bank_cash'",
			);
			if (BigInt(cash.rows[0]?.value ?? "0") < 2000n)
				throw new Error("Insufficient available cash for hold.");
			await client.query(
				"INSERT INTO funding_lab_holds (id,state,amount) VALUES ($1,'held',2000)",
				[id],
			);
			await writeJournal(client, "lab_hold", id, [
				debit("bank_holding", 2000n),
				credit("bank_cash", 2000n),
			]);
		} else {
			if (state !== "held")
				throw new Error("Only an active simulated hold can be released.");
			await writeJournal(
				client,
				action === "cancel" ? "lab_hold_cancel" : "lab_hold_clear",
				id,
				[
					debit(action === "cancel" ? "bank_cash" : "bank_reserve", 2000n),
					credit("bank_holding", 2000n),
				],
			);
			await client.query("UPDATE funding_lab_holds SET state=$2 WHERE id=$1", [
				id,
				action === "cancel" ? "canceled" : "cleared",
			]);
		}
		await client.query("COMMIT");
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	} finally {
		client.release();
	}
}

async function snapshot(pool: PoolType, label: string): Promise<Snapshot> {
	const result = await pool.query<{
		account: string;
		amount: string;
	}>(`SELECT account,
	 COALESCE(sum(CASE WHEN account IN ('bank_cash','bank_pending','bank_holding','bank_reserve') THEN debit_minor-credit_minor ELSE credit_minor-debit_minor END),0)::text AS amount
	 FROM ledger_entries GROUP BY account`);
	const amounts = new Map(result.rows.map((row) => [row.account, row.amount]));
	const get = (account: string) => amounts.get(account) ?? "0";
	const bankCash = get("bank_cash");
	const pending = get("bank_pending");
	const holding = get("bank_holding");
	const reserve = get("bank_reserve");
	const unallocated = get("unallocated_customer_funds");
	const pendingCustomer = get("pending_customer_funds");
	const payable = get("contractor_payable");
	const transit = get("money_in_transit");
	const fee = get("fee_revenue");
	const assets = [bankCash, pending, holding, reserve].reduce(
		(sum, value) => sum + BigInt(value),
		0n,
	);
	const liabilities = [
		unallocated,
		pendingCustomer,
		payable,
		transit,
		fee,
	].reduce((sum, value) => sum + BigInt(value), 0n);
	const attempts = await pool.query<{ count: number }>(
		"SELECT count(*)::int AS count FROM payout_attempts",
	);
	if (
		assets !== liabilities ||
		[bankCash, pending, holding, reserve].some((value) => BigInt(value) < 0n)
	)
		throw new Error("Funding lab accounting invariant failed.");
	return {
		label,
		bankCash,
		pending,
		holding,
		reserve,
		unallocated,
		pendingCustomer,
		payable,
		transit,
		fee,
		attempts: attempts.rows[0]?.count ?? 0,
		balanced: true,
	};
}

async function journals(pool: PoolType) {
	const result =
		await pool.query(`SELECT j.source_type AS "sourceType", j.source_id AS "sourceId",
	 json_agg(json_build_object('account',e.account,'debitMinor',e.debit_minor::text,'creditMinor',e.credit_minor::text) ORDER BY e.id) AS lines
	 FROM ledger_journals j JOIN ledger_entries e ON e.journal_id=j.id GROUP BY j.id ORDER BY j.created_at,j.id`);
	return result.rows;
}

async function runCase(pool: PoolType, returned: boolean) {
	await migrate(pool);
	await initialise(pool);
	const job = await createDraftJob(pool, {
		title: "Synthetic two-legged funding",
		gross: 10000n,
		platformFee: 3000n,
		allocations: [{ contractorId: "contractor_mara", amount: 7000n }],
	});
	const checkpoints: Snapshot[] = [];
	const decisions: string[] = [];
	decisions.push(await fundingEvent(pool, "funding_pending", "pending"));
	checkpoints.push(await snapshot(pool, "Debit pending"));
	let blocked = false;
	try {
		await approveJob(pool, job.id);
	} catch (error) {
		if (
			!(error instanceof Error) ||
			!error.message.includes("Insufficient unallocated")
		)
			throw error;
		blocked = true;
	}
	if (!blocked) throw new Error("Pending funds unexpectedly authorized a job.");
	if (returned) {
		decisions.push(await fundingEvent(pool, "funding_returned", "returned"));
		decisions.push(await fundingEvent(pool, "funding_returned", "returned"));
		decisions.push(await fundingEvent(pool, "funding_late_settled", "settled"));
		checkpoints.push(
			await snapshot(pool, "Debit returned; delayed settlement ignored"),
		);
		try {
			await approveJob(pool, job.id);
			throw new Error("Returned funding unexpectedly authorized a job.");
		} catch (error) {
			if (
				!(error instanceof Error) ||
				!error.message.includes("Insufficient unallocated")
			)
				throw error;
		}
	} else {
		decisions.push(await fundingEvent(pool, "funding_settled", "settled"));
		decisions.push(await fundingEvent(pool, "funding_settled", "settled"));
		decisions.push(
			await fundingEvent(pool, "funding_delayed_pending", "pending"),
		);
		checkpoints.push(await snapshot(pool, "Debit settled; funds available"));
		await bookHold(pool, "reserve_cancel", "hold");
		checkpoints.push(await snapshot(pool, "Reserve hold"));
		await bookHold(pool, "reserve_cancel", "cancel");
		checkpoints.push(await snapshot(pool, "Hold canceled"));
		await bookHold(pool, "reserve_clear", "hold");
		await bookHold(pool, "reserve_clear", "clear");
		checkpoints.push(await snapshot(pool, "Reserve book transfer cleared"));
		await approveJob(pool, job.id);
		const obligation = await pool.query<{ id: string }>(
			"SELECT id FROM obligations WHERE job_id=$1",
			[job.id],
		);
		const batch = await createPayoutBatch(pool, [obligation.rows[0]?.id ?? ""]);
		await submitPayoutBatch(pool, batch.id, {
			mode: "replay",
			outcome: "settled",
		});
		checkpoints.push(
			await snapshot(pool, "Simulated contractor payout settled"),
		);
	}
	return {
		checkpoints,
		decisions,
		journals: await journals(pool),
		blockedWhilePending: blocked,
	};
}

export async function createFundingReserveLab(
	storage: PoolType,
	databaseUrl: string,
) {
	const runId = randomUUID();
	const prefix = `funding_${runId.replaceAll("-", "")}`;
	const schemas = [`${prefix}_ok`, `${prefix}_return`];
	const admin = new Pool({ connectionString: databaseUrl });
	const pools: PoolType[] = [];
	try {
		for (const schema of schemas) {
			await admin.query(`CREATE SCHEMA ${schema}`);
			pools.push(
				new Pool({
					connectionString: databaseUrl,
					options: `-c search_path=${schema}`,
				}),
			);
		}
		const [successPool, returnPool] = pools;
		if (!successPool || !returnPool)
			throw new Error("Failed to create isolated funding schemas.");
		const success = await runCase(successPool, false);
		const returned = await runCase(returnPool, true);
		const evidence = { runId, source: "replay", success, returned };
		await storage.query(
			"INSERT INTO funding_lab_runs (id,source,evidence) VALUES ($1,'replay',$2::jsonb)",
			[runId, JSON.stringify(evidence)],
		);
		return evidence;
	} finally {
		for (const pool of pools) await pool.end();
		for (const schema of schemas)
			await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
		await admin.end();
	}
}
