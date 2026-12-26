import { type FormEvent, useCallback, useEffect, useState } from "react";
import { request } from "../lib/api";
import { formatUsd } from "../lib/money";

type ExternalObligation = {
	source: string;
	externalId: string;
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
			<h2 id="external-obligations-title">External obligations</h2>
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
									<td>Awaiting evidence</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</section>
	);
}
