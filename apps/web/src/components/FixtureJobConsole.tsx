import { useState } from "react";

type Contractor = "A" | "B";
type Stage = "editing" | "draft" | "due" | "settled" | "returned";
type Job = {
	gross: number;
	fee: number;
	allocation: number;
	contractor: Contractor;
};

function parseJob(
	gross: string,
	fee: string,
	allocation: string,
	contractor: Contractor,
): Job | null {
	const values = [gross, fee, allocation];
	if (!values.every((value) => /^\d{1,5}$/.test(value))) return null;
	const [total, platform, payout] = values.map(Number);
	if (total === undefined || platform === undefined || payout === undefined)
		return null;
	if (total < 1 || total > 10000 || payout < 1 || platform + payout !== total)
		return null;
	return { gross: total, fee: platform, allocation: payout, contractor };
}

export function FixtureJobConsole() {
	const [gross, setGross] = useState("100");
	const [fee, setFee] = useState("10");
	const [allocation, setAllocation] = useState("90");
	const [contractor, setContractor] = useState<Contractor>("A");
	const [mapping, setMapping] = useState<Record<Contractor, boolean>>({
		A: false,
		B: false,
	});
	const [stage, setStage] = useState<Stage>("editing");
	const [job, setJob] = useState<Job | null>(null);
	const [selected, setSelected] = useState(false);
	const [error, setError] = useState("");
	function create() {
		const parsed = parseJob(gross, fee, allocation, contractor);
		if (!parsed) {
			setError(
				"Use whole synthetic dollars: gross must equal fee plus a positive allocation, up to $10,000.",
			);
			return;
		}
		setJob(parsed);
		setStage("draft");
		setError("");
		setSelected(false);
	}
	return (
		<section
			className="column-evidence"
			aria-labelledby="fixture-console-title"
		>
			<h3 id="fixture-console-title">Build a synthetic payout job</h3>
			<p>
				Use fixture amounts and fictional contractors only. This independent
				browser-only exercise never sends a provider request.
			</p>
			<div className="column-evidence-form">
				<label>
					Gross (whole dollars)
					<input
						type="number"
						min="1"
						max="10000"
						value={gross}
						onChange={(event) => setGross(event.currentTarget.value)}
						disabled={stage !== "editing"}
					/>
				</label>
				<label>
					Fee (whole dollars)
					<input
						type="number"
						min="0"
						max="10000"
						value={fee}
						onChange={(event) => setFee(event.currentTarget.value)}
						disabled={stage !== "editing"}
					/>
				</label>
				<label>
					Contractor allocation (whole dollars)
					<input
						type="number"
						min="1"
						max="10000"
						value={allocation}
						onChange={(event) => setAllocation(event.currentTarget.value)}
						disabled={stage !== "editing"}
					/>
				</label>
				<label>
					Fictional contractor
					<select
						value={contractor}
						onChange={(event) =>
							setContractor(event.currentTarget.value as Contractor)
						}
						disabled={stage !== "editing"}
					>
						<option value="A">Fixture A</option>
						<option value="B">Fixture B</option>
					</select>
				</label>
			</div>
			<div className="column-evidence-controls">
				<button
					type="button"
					className="button outline small"
					disabled={stage !== "editing"}
					onClick={create}
				>
					Create synthetic draft
				</button>
				<button
					type="button"
					className="button outline small"
					disabled={stage !== "draft"}
					onClick={() => setStage("due")}
				>
					Approve synthetic draft
				</button>
				<button
					type="button"
					className="button outline small"
					onClick={() => {
						setStage("editing");
						setJob(null);
						setSelected(false);
						setError("");
					}}
				>
					Start another fixture
				</button>
			</div>
			{error && <p role="alert">{error}</p>}
			{job && (
				<p>
					<output>
						Fixture {job.contractor} · gross ${job.gross} · fee ${job.fee} ·
						payable ${job.allocation} · {stage}
					</output>
				</p>
			)}
			<FixtureQueue
				job={job}
				stage={stage}
				mapping={mapping}
				setMapping={setMapping}
				selected={selected}
				setSelected={setSelected}
				setStage={setStage}
			/>
		</section>
	);
}

function FixtureQueue({
	job,
	stage,
	mapping,
	setMapping,
	selected,
	setSelected,
	setStage,
}: {
	job: Job | null;
	stage: Stage;
	mapping: Record<Contractor, boolean>;
	setMapping: (value: Record<Contractor, boolean>) => void;
	selected: boolean;
	setSelected: (value: boolean) => void;
	setStage: (value: Stage) => void;
}) {
	if (!job) return null;
	const mapped = mapping[job.contractor];
	return (
		<div className="column-evidence-result">
			<p>
				Fixture counterparty {job.contractor}:{" "}
				{mapped ? "mapped" : "not mapped"}. No real IDs are used.
			</p>
			<button
				type="button"
				className="button outline small"
				onClick={() => setMapping({ ...mapping, [job.contractor]: !mapped })}
			>
				{mapped ? "Remove fixture mapping" : "Map fixture counterparty"}
			</button>{" "}
			<label>
				<input
					type="checkbox"
					checked={selected}
					disabled={stage !== "due"}
					onChange={(event) => setSelected(event.currentTarget.checked)}
				/>{" "}
				Select synthetic payable
			</label>{" "}
			<button
				type="button"
				className="button outline small"
				disabled={stage !== "due" || !selected || !mapped}
				onClick={() => {
					setStage("settled");
					setSelected(false);
				}}
			>
				Simulate selected settlement
			</button>{" "}
			<button
				type="button"
				className="button outline small"
				disabled={stage !== "due" || !selected || !mapped}
				onClick={() => {
					setStage("returned");
					setSelected(false);
				}}
			>
				Simulate selected return
			</button>{" "}
			<button
				type="button"
				className="button outline small"
				disabled={stage !== "returned"}
				onClick={() => setStage("due")}
			>
				Retry fixture payable
			</button>
		</div>
	);
}
