import {
	type Comparison,
	bucketNames,
	useBucketReportAudit,
} from "../hooks/useBucketReportAudit";
import { downloadJson } from "../lib/download";
import { CloseReview } from "./CloseReview";
import { DailySummaryDemo } from "./DailySummaryDemo";
import { ReceivingNumberDemo } from "./ReceivingNumberDemo";
export function BucketReportAudit() {
	const {
		setFile,
		account,
		setAccount,
		from,
		setFrom,
		to,
		setTo,
		opening,
		setOpening,
		result,
		error,
		comparison,
		invalidate,
		inspect,
		compare,
	} = useBucketReportAudit();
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
					className="bucket-report-file"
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
					<button
						type="button"
						className="button outline"
						disabled={result.issues.length > 0}
						onClick={() => void compare()}
					>
						Compare payout journals locally
					</button>
					{comparison && <BucketComparison comparison={comparison} />}
				</div>
			)}
			<CloseReview />
			<DailySummaryDemo />
			<ReceivingNumberDemo />
		</section>
	);
}

function BucketComparison({ comparison }: { comparison: Comparison }) {
	return (
		<div>
			<p>{comparison.disclaimer}</p>
			<button
				type="button"
				className="button outline"
				onClick={() => downloadJson("bucket-ledger-review.json", comparison)}
			>
				Export comparison
			</button>
			<ul>
				{comparison.rows.map((row, index) => (
					<li key={`${row.transactionId}:${row.transactionType}:${index}`}>
						{row.transactionId} · {row.transactionType} · available{" "}
						{row.available.status} (report {row.available.reportAmount}, ledger{" "}
						{row.available.ledgerAmount ?? "unknown"}) {row.available.reason} ·
						pending {row.pending.status} · locked {row.locked.status} · holding{" "}
						{row.holding.status}
					</li>
				))}
			</ul>
		</div>
	);
}
