import { useState } from "react";

type Fixture = "mapped" | "unmapped";

export function SyntheticPreflight() {
	const [fixture, setFixture] = useState<Fixture>("mapped");
	const [checked, setChecked] = useState<Fixture | null>(null);
	return (
		<section className="column-evidence" aria-labelledby="preflight-title">
			<h3 id="preflight-title">Synthetic payout preflight</h3>
			<p>
				Inspect fixed account and counterparty fixtures before a modeled payout.
				This does not access or validate Column records.
			</p>
			<label htmlFor="preflight-fixture">Fixture configuration</label>{" "}
			<select
				id="preflight-fixture"
				value={fixture}
				onChange={(event) => {
					setFixture(event.currentTarget.value as Fixture);
					setChecked(null);
				}}
			>
				<option value="mapped">Mapped synthetic counterparty</option>
				<option value="unmapped">Missing synthetic mapping</option>
			</select>{" "}
			<button
				type="button"
				className="button outline small"
				onClick={() => setChecked(fixture)}
			>
				Check fixture
			</button>
			{checked && (
				<p>
					<output>
						{checked === "mapped"
							? "Fixture account: USD and active · fixture counterparty: mapped · modeled check passes"
							: "Fixture account: USD and active · fixture counterparty: missing · modeled payout blocked"}
					</output>
				</p>
			)}
			<p>
				Only synthetic labels are shown. A passing fixture does not establish
				provider access, account status, ownership, or authorization.
			</p>
		</section>
	);
}
