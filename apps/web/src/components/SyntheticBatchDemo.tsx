import { useState } from "react";

type Outcome = "settled" | "returned";
type Status = "due" | Outcome;
type Account = "payable" | "transit" | "cash";
type Item = { id: string; amount: number; status: Status };
type Entry = { debit: Account; credit: Account; amount: number };

const initialItems: Item[] = [
	{ id: "A", amount: 90, status: "due" },
	{ id: "B", amount: 60, status: "due" },
	{ id: "C", amount: 40, status: "due" },
];

function batchTotals(journal: Entry[], report: number[]) {
	const cashChange = journal.reduce(
		(sum, entry) =>
			sum +
			(entry.debit === "cash" ? entry.amount : 0) -
			(entry.credit === "cash" ? entry.amount : 0),
		0,
	);
	const payableChange = journal.reduce(
		(sum, entry) =>
			sum +
			(entry.credit === "payable" ? entry.amount : 0) -
			(entry.debit === "payable" ? entry.amount : 0),
		0,
	);
	const transit = journal.reduce(
		(sum, entry) =>
			sum +
			(entry.credit === "transit" ? entry.amount : 0) -
			(entry.debit === "transit" ? entry.amount : 0),
		0,
	);
	const reportChange = report.reduce((sum, value) => sum + value, 0);
	const total = journal.reduce((sum, entry) => sum + entry.amount, 0);

	return { cashChange, payableChange, transit, reportChange, total };
}

function useSyntheticBatch() {
	const [items, setItems] = useState(initialItems);
	const [selected, setSelected] = useState<string[]>([]);
	const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
	const [journal, setJournal] = useState<Entry[]>([]);
	const [report, setReport] = useState<number[]>([]);
	const { cashChange, payableChange, transit, reportChange, total } =
		batchTotals(journal, report);

	function submit() {
		const chosen = items.filter(
			(item) => item.status === "due" && selected.includes(item.id),
		);
		if (!chosen.length) return;
		const entries: Entry[] = [];
		const reportRows: number[] = [];
		for (const item of chosen) {
			const outcome = outcomes[item.id] ?? "settled";
			entries.push({
				debit: "payable",
				credit: "transit",
				amount: item.amount,
			});
			entries.push({
				debit: "transit",
				credit: outcome === "settled" ? "cash" : "payable",
				amount: item.amount,
			});
			if (outcome === "settled") reportRows.push(-item.amount);
		}
		setItems((current) =>
			current.map((item) =>
				chosen.some((chosenItem) => chosenItem.id === item.id)
					? { ...item, status: outcomes[item.id] ?? "settled" }
					: item,
			),
		);
		setJournal((current) => [...current, ...entries]);
		setReport((current) => [...current, ...reportRows]);
		setSelected([]);
	}

	return {
		items,
		setItems,
		selected,
		setSelected,
		outcomes,
		setOutcomes,
		cashChange,
		payableChange,
		transit,
		reportChange,
		total,
		submit,
	};
}

export function SyntheticBatchDemo() {
	const {
		items,
		setItems,
		selected,
		setSelected,
		outcomes,
		setOutcomes,
		cashChange,
		payableChange,
		transit,
		reportChange,
		total,
		submit,
	} = useSyntheticBatch();
	return (
		<section
			className="column-evidence"
			aria-labelledby="synthetic-batch-title"
		>
			<h3 id="synthetic-batch-title">Synthetic batch queue</h3>
			<p>
				Independent in-memory fixtures, reset on reload. Choose a modeled
				outcome for each selected payable. No provider calls or real transfers
				occur.
			</p>
			<div className="table-wrap">
				<table>
					<caption>Fictional payables</caption>
					<thead>
						<tr>
							<th>Select</th>
							<th>Payable</th>
							<th>Status</th>
							<th>Outcome</th>
							<th>Action</th>
						</tr>
					</thead>
					<tbody>
						{items.map((item) => (
							<tr key={item.id}>
								<td>
									<input
										aria-label={`Select payable ${item.id}`}
										type="checkbox"
										disabled={item.status !== "due"}
										checked={selected.includes(item.id)}
										onChange={(event) =>
											setSelected((current) =>
												event.target.checked
													? [...current, item.id]
													: current.filter((id) => id !== item.id),
											)
										}
									/>
								</td>
								<td>
									{item.id} · ${item.amount}
								</td>
								<td>{item.status}</td>
								<td>
									<select
										aria-label={`Outcome for payable ${item.id}`}
										value={outcomes[item.id] ?? "settled"}
										disabled={item.status !== "due"}
										onChange={(event) =>
											setOutcomes((current) => ({
												...current,
												[item.id]: event.target.value as Outcome,
											}))
										}
									>
										<option value="settled">Settle</option>
										<option value="returned">Return</option>
									</select>
								</td>
								<td>
									{item.status === "returned" && (
										<button
											type="button"
											onClick={() =>
												setItems((current) =>
													current.map((row) =>
														row.id === item.id && row.status === "returned"
															? { ...row, status: "due" }
															: row,
													),
												)
											}
										>
											Retry {item.id}
										</button>
									)}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<button
				type="button"
				className="button outline small"
				disabled={!selected.length}
				onClick={submit}
			>
				Simulate selected batch
			</button>
			<p>
				<output>
					Cash ${1000 + cashChange} · payable ${190 + payableChange} · transit $
					{transit} · unallocated $810
				</output>
			</p>
			<p>
				<output>
					Journal debits ${total} · credits ${total} · cash change ${cashChange}{" "}
					· report change ${reportChange} ·{" "}
					{cashChange === reportChange &&
					1000 + cashChange === 810 + 190 + payableChange &&
					transit === 0
						? "reconciled"
						: "difference"}
				</output>
			</p>
			<p>
				Settlements debit payable and clear transit to cash; modeled immediate
				returns restore payable with no cash movement. The fixture report is
				synthetic, not provider evidence.
			</p>
		</section>
	);
}
