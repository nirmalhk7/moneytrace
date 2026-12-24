import { useRef, useState } from "react";
import { type BucketAudit, auditBucketReport } from "../lib/bucket-report";
const bucketNames = ["available", "pending", "locked", "holding"] as const;
type Bucket = (typeof bucketNames)[number];
export function BucketReportAudit() {
	const [file, setFile] = useState<File | null>(null);
	const [account, setAccount] = useState("");
	const [from, setFrom] = useState("");
	const [to, setTo] = useState("");
	const [opening, setOpening] = useState<Record<Bucket, string>>({
		available: "",
		pending: "",
		locked: "",
		holding: "",
	});
	const [result, setResult] = useState<BucketAudit | null>(null);
	const [error, setError] = useState("");
	const revision = useRef(0);
	function invalidate() {
		revision.current += 1;
		setResult(null);
		setError("");
	}
	async function inspect() {
		const current = ++revision.current;
		setError("");
		setResult(null);
		try {
			if (!file) throw new Error("Choose a JSON report first.");
			const audited = auditBucketReport(
				await file.text(),
				account.trim(),
				from.trim(),
				to.trim(),
				opening,
			);
			if (current === revision.current) setResult(audited);
		} catch (cause) {
			if (current === revision.current)
				setError(
					cause instanceof Error ? cause.message : "Unable to inspect report.",
				);
		}
	}
	return (
		<section className="panel" aria-labelledby="bucket-title">
			<div className="section-kicker">LOCAL REPORT EVIDENCE</div>
			<h2 id="bucket-title">Check four balance buckets</h2>
			<p>
				Select a Column transaction report JSON array for one USD account in
				chronological order. Enter trusted opening balances and an explicit
				half-open time window. All amounts are integer cents.
			</p>
			<p>
				This checks arithmetic and row ordering; it cannot prove the file is
				complete or that Column supplied it. Reporting-day boundaries depend on
				the platform reporting timezone. Account activities are a separate,
				eventually consistent source.
			</p>
			<label>
				Report JSON{" "}
				<input
					type="file"
					accept="application/json,.json"
					onChange={(e) => {
						setFile(e.target.files?.[0] ?? null);
						invalidate();
					}}
				/>
			</label>
			<div className="column-evidence-form">
				<label>
					Bank account ID{" "}
					<input
						className="text-input"
						value={account}
						onChange={(e) => {
							setAccount(e.target.value);
							invalidate();
						}}
					/>
				</label>
				<label>
					From, inclusive{" "}
					<input
						className="text-input"
						placeholder="2026-12-20T00:00:00Z"
						value={from}
						onChange={(e) => {
							setFrom(e.target.value);
							invalidate();
						}}
					/>
				</label>
				<label>
					To, exclusive{" "}
					<input
						className="text-input"
						placeholder="2026-12-21T00:00:00Z"
						value={to}
						onChange={(e) => {
							setTo(e.target.value);
							invalidate();
						}}
					/>
				</label>
			</div>
			<div className="column-evidence-form">
				{bucketNames.map((bucket) => (
					<label key={bucket}>
						Opening {bucket} cents
						<input
							className="text-input"
							value={opening[bucket]}
							onChange={(e) => {
								setOpening({ ...opening, [bucket]: e.target.value });
								invalidate();
							}}
						/>
					</label>
				))}
			</div>
			<button
				type="button"
				className="button outline"
				onClick={() => void inspect()}
			>
				Check report
			</button>
			{error && (
				<p role="alert" className="error-message">
					{error}
				</p>
			)}
			{result && (
				<div>
					<p>
						{result.rows} rows inspected · {result.issues.length} items to
						review
					</p>
					<ul>
						{bucketNames.map((bucket) => (
							<li key={bucket}>
								{bucket}: {result.opening[bucket]} → {result.closing[bucket]}{" "}
								cents
							</li>
						))}
					</ul>
					{result.issues.length > 0 && (
						<ul>
							{result.issues.map((issue, index) => (
								<li key={`${index}:${issue}`}>{issue}</li>
							))}
						</ul>
					)}
				</div>
			)}
		</section>
	);
}
