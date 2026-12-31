import { type FormEvent, useCallback, useEffect, useState } from "react";
import { request } from "../lib/api";
import { formatUsd } from "../lib/money";
import {
	type ActivityRevision,
	CaseActivityReview,
} from "./CaseActivityReview";

type CaseKey = { source: string; externalId: string };

type ExternalObligation = CaseKey & {
	bankAccountId: string;
	beneficiaryReference: string;
	amountMinor: string;
};

export function ExternalObligations() {
	const [items, setItems] = useState<ExternalObligation[]>([]);
	const [error, setError] = useState("");
	const refresh = useCallback(async () => {
		const result = await request<{ obligations: ExternalObligation[] }>(
			"/api/external-obligations",
		);
		setItems(result.obligations);
	}, []);
	useEffect(() => {
		void refresh().catch((cause: unknown) =>
			setError(
				cause instanceof Error ? cause.message : "Could not load obligations.",
			),
		);
	}, [refresh]);
	async function importObligation(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = event.currentTarget;
		const data = new FormData(form);
		setError("");
		try {
			await request("/api/external-obligations", {
				method: "POST",
				body: JSON.stringify({
					source: "synthetic",
					externalId: data.get("externalId"),
					bankAccountId: data.get("bankAccountId"),
					beneficiaryReference: data.get("beneficiaryReference"),
					amountMinor: data.get("amountMinor"),
					currency: "USD",
				}),
			});
			await refresh();
			form.reset();
		} catch (cause) {
			setError(
				cause instanceof Error ? cause.message : "Could not import obligation.",
			);
		}
	}
	return (
		<section className="panel" aria-labelledby="external-obligations-title">
			<h2 id="external-obligations-title">Payout exception desk</h2>
			<p>
				Imported synthetic obligations awaiting funding and payout evidence.
			</p>
			<details>
				<summary>Import a synthetic obligation</summary>
				<form onSubmit={(event) => void importObligation(event)}>
					<label>
						External ID <input name="externalId" required maxLength={160} />
					</label>
					<label>
						Bank account ID{" "}
						<input name="bankAccountId" required maxLength={160} />
					</label>
					<label>
						Beneficiary reference{" "}
						<input name="beneficiaryReference" required maxLength={160} />
					</label>
					<label>
						Amount in cents{" "}
						<input
							name="amountMinor"
							inputMode="numeric"
							pattern="[1-9][0-9]{0,17}"
							required
						/>
					</label>
					<button type="submit" className="button outline">
						Import obligation
					</button>
				</form>
			</details>
			{error && <p role="alert">{error}</p>}
			{items.length === 0 ? (
				<p>No external obligations imported.</p>
			) : (
				<div className="table-wrap">
					<table>
						<thead>
							<tr>
								<th>OBLIGATION</th>
								<th>BENEFICIARY</th>
								<th>ACCOUNT</th>
								<th>AMOUNT</th>
								<th>CASE</th>
							</tr>
						</thead>
						<tbody>
							{items.map((item) => (
								<tr key={JSON.stringify([item.source, item.externalId])}>
									<td>
										{item.source} · {item.externalId}
									</td>
									<td>{item.beneficiaryReference}</td>
									<td>{item.bankAccountId}</td>
									<td>{formatUsd(item.amountMinor)}</td>
									<td>
										<CaseActions item={item} />
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</section>
	);
}

type CaseAction = "evidence" | "dispositions" | "activity";

function useCaseActions(item: ExternalObligation) {
	const [error, setError] = useState("");
	const [message, setMessage] = useState("");
	const [selectedRevision, setSelectedRevision] = useState("");
	const [evidence, setEvidence] = useState<
		Array<{
			reportId: string;
			rowNumber: number;
			bankAccountId: string;
			transferId: string | null;
			amountMinor: string;
			accountMatches: boolean;
			otherCaseCount: number;
			otherCases: CaseKey[];
		}>
	>([]);
	const [revisions, setRevisions] = useState<ActivityRevision[]>([]);
	const [dispositions, setDispositions] = useState<
		Array<{
			decision: "wait" | "escalate";
			note: string;
			createdAt: string;
			activityRevisionId?: string;
		}>
	>([]);
	async function loadCase() {
		const query = new URLSearchParams({
			source: item.source,
			externalId: item.externalId,
		});
		const result = await request<{
			evidence: typeof evidence;
			dispositions: typeof dispositions;
			activity?: ActivityRevision[];
		}>(`/api/exception-cases/export?${query}`);
		setEvidence(result.evidence);
		setDispositions(result.dispositions);
		setRevisions(result.activity ?? []);
	}
	async function submit(event: FormEvent<HTMLFormElement>, kind: CaseAction) {
		event.preventDefault();
		const form = event.currentTarget;
		const data = new FormData(form);
		const body = Object.fromEntries(data);
		const payload =
			kind === "evidence"
				? { ...body, rowNumber: Number(body.rowNumber) }
				: { ...body, activityRevisionId: body.activityRevisionId || undefined };
		setError("");
		setMessage("");
		try {
			const result = await request<{ revisionId?: string; recorded?: boolean }>(
				`/api/exception-cases/${kind}`,
				{
					method: "POST",
					body: JSON.stringify({
						source: item.source,
						externalId: item.externalId,
						...payload,
					}),
				},
			);
			if (result?.revisionId) setSelectedRevision(result.revisionId);
			setMessage(
				{
					evidence: "Evidence link recorded.",
					dispositions:
						result?.recorded === false
							? "Disposition already recorded."
							: "Disposition recorded.",
					activity: "Activity review saved.",
				}[kind],
			);
			form.reset();
			await loadCase();
		} catch (cause) {
			setError(
				cause instanceof Error ? cause.message : "Could not update case.",
			);
		}
	}
	async function exportCase() {
		try {
			const query = new URLSearchParams({
				source: item.source,
				externalId: item.externalId,
			});
			const evidence = await request<unknown>(
				`/api/exception-cases/export?${query}`,
			);
			const url = URL.createObjectURL(
				new Blob([JSON.stringify(evidence, null, 2)], {
					type: "application/json",
				}),
			);
			const link = document.createElement("a");
			link.href = url;
			link.download = "moneytrace-exception-case.json";
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
		} catch (cause) {
			setError(
				cause instanceof Error ? cause.message : "Could not export case.",
			);
		}
	}
	return {
		error,
		setError,
		message,
		evidence,
		dispositions,
		revisions,
		selectedRevision,
		setSelectedRevision,
		loadCase,
		submit,
		exportCase,
	};
}

function CaseActions({ item }: { item: ExternalObligation }) {
	const {
		error,
		setError,
		message,
		evidence,
		dispositions,
		revisions,
		selectedRevision,
		setSelectedRevision,
		loadCase,
		submit,
		exportCase,
	} = useCaseActions(item);
	return (
		<details
			onToggle={(event) => {
				if (event.currentTarget.open)
					void loadCase().catch(() => setError("Could not load case."));
			}}
		>
			<summary>Unresolved · inspect</summary>
			<p>
				Funding and ledger account scope are unverified. No payout is
				authorized.
			</p>
			{evidence.map((row) => (
				<div key={JSON.stringify([row.reportId, row.rowNumber])}>
					<p>
						{row.reportId} row {row.rowNumber} ·{" "}
						{row.transferId ?? "No transfer ID"} · {formatUsd(row.amountMinor)}{" "}
						· {row.bankAccountId} ·{" "}
						{row.accountMatches ? "Account matches" : "Account conflict"}
					</p>
					{row.otherCaseCount > 0 && (
						<details>
							<summary>
								Cited by {row.otherCaseCount} other{" "}
								{row.otherCaseCount === 1 ? "case" : "cases"}
							</summary>
							<ul>
								{row.otherCases.map(({ source, externalId }) => (
									<li key={JSON.stringify([source, externalId])}>
										{source} · {externalId}
									</li>
								))}
							</ul>
						</details>
					)}
				</div>
			))}
			{item.source === "synthetic" && (
				<CaseActivityReview
					revisions={revisions}
					onSubmit={(event) => void submit(event, "activity")}
				/>
			)}
			<h4>Disposition history</h4>
			{dispositions.length === 0 ? (
				<p>No dispositions recorded.</p>
			) : (
				<ol aria-label="Disposition history">
					{dispositions.map((entry, index) => (
						<li
							key={JSON.stringify([
								entry.createdAt,
								entry.decision,
								entry.note,
								index,
							])}
						>
							<strong>
								{entry.decision === "wait" ? "Wait for evidence" : "Escalate"}
							</strong>
							{" · "}
							{entry.createdAt} · {entry.note}
							{entry.activityRevisionId &&
								` · Activity revision ${entry.activityRevisionId}`}
						</li>
					))}
				</ol>
			)}
			<CaseForms
				onSubmit={(event, kind) => void submit(event, kind)}
				revisions={revisions}
				selectedRevision={selectedRevision}
				onSelectRevision={setSelectedRevision}
			/>
			<button
				type="button"
				className="button outline small"
				onClick={() => void exportCase()}
			>
				Export case JSON
			</button>
			{message && <output>{message}</output>}
			{error && <p role="alert">{error}</p>}
		</details>
	);
}

function CaseForms({
	onSubmit,
	revisions,
	selectedRevision,
	onSelectRevision,
}: {
	onSubmit: (event: FormEvent<HTMLFormElement>, kind: CaseAction) => void;
	revisions: ActivityRevision[];
	selectedRevision: string;
	onSelectRevision: (revision: string) => void;
}) {
	return (
		<>
			<form onSubmit={(event) => onSubmit(event, "evidence")}>
				<label>
					Report ID <input name="reportId" required maxLength={160} />
				</label>
				<label>
					Report row <input name="rowNumber" type="number" min="1" required />
				</label>
				<button type="submit" className="button outline small">
					Link evidence
				</button>
			</form>
			<form onSubmit={(event) => onSubmit(event, "dispositions")}>
				<label>
					Disposition{" "}
					<select name="decision">
						<option value="wait">Wait for evidence</option>
						<option value="escalate">Escalate</option>
					</select>
				</label>
				{revisions.length > 0 && (
					<label>
						Activity revision
						<select
							name="activityRevisionId"
							value={selectedRevision}
							onChange={(event) => onSelectRevision(event.target.value)}
						>
							<option value="">No activity revision</option>
							{revisions.map(({ revisionId }) => (
								<option key={revisionId} value={revisionId}>
									Revision {revisionId}
								</option>
							))}
						</select>
					</label>
				)}
				<label>
					Note <input name="note" required maxLength={500} />
				</label>
				<button type="submit" className="button outline small">
					Record disposition
				</button>
			</form>
		</>
	);
}
