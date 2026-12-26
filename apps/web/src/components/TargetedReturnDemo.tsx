import { useState } from "react";

type Transfer = "acht_fixture_return" | "acht_fixture_missing";

export function TargetedReturnDemo() {
	const [transfer, setTransfer] = useState<Transfer>("acht_fixture_return");
	const [checked, setChecked] = useState<Transfer | null>(null);
	return (
		<section
			className="column-evidence"
			aria-labelledby="targeted-return-title"
		>
			<h3 id="targeted-return-title">Targeted synthetic return lookup</h3>
			<p>
				Choose a fixture to inspect. This search runs only in the current tab
				and does not query Column.
			</p>
			<label htmlFor="fixture-transfer">Fixture transfer</label>{" "}
			<select
				id="fixture-transfer"
				value={transfer}
				onChange={(event) => {
					setTransfer(event.currentTarget.value as Transfer);
					setChecked(null);
				}}
			>
				<option value="acht_fixture_return">Known returned payout</option>
				<option value="acht_fixture_missing">No return evidence</option>
			</select>{" "}
			<button
				type="button"
				className="button outline small"
				onClick={() => setChecked(transfer)}
			>
				Inspect fixture
			</button>
			{checked && (
				<p>
					<output>
						{checked === "acht_fixture_return"
							? "acht_fixture_return · R02 · return evidence found"
							: "acht_fixture_missing · no return evidence in this fixture"}
					</output>
				</p>
			)}
			<p>
				A missing fixture is not proof that a real transfer has no return.{" "}
				<a href="https://docs.column.com/api/ach-return/get-an-ach-return/">
					Column return lookup reference
				</a>
			</p>
		</section>
	);
}
