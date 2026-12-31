import { useEffect, useState } from "react";
import { ActionControls } from "./ActionControls";

type Phase = "missing" | "evidence" | "repaired";
const storageKey = "moneytrace.synthetic-repair.v1";

function loadPhase(): Phase {
	try {
		const saved = sessionStorage.getItem(storageKey);
		return saved === "evidence" || saved === "repaired" ? saved : "missing";
	} catch {
		return "missing";
	}
}

export function SyntheticRepairLab() {
	const [phase, setPhase] = useState<Phase>(loadPhase);
	const [storageAvailable, setStorageAvailable] = useState(true);
	useEffect(() => {
		try {
			sessionStorage.setItem(storageKey, phase);
		} catch {
			setStorageAvailable(false);
		}
	}, [phase]);
	return (
		<section className="column-evidence" aria-labelledby="repair-title">
			<h3 id="repair-title">Synthetic report and repair</h3>
			<p>
				Load a fixed synthetic settlement row, then repair a modeled missing
				journal. No user file is uploaded and no real ledger or provider is
				changed.
			</p>
			<ActionControls
				state={phase}
				setState={setPhase}
				actions={[
					["Load synthetic report", "missing", "evidence"],
					["Repair fixture journal", "evidence", "repaired"],
					["Reset repair fixture", null, "missing"],
				]}
			/>
			<p>
				<output>
					{phase === "missing"
						? "Synthetic settlement journal missing · report not loaded"
						: phase === "evidence"
							? "Fixed report row: synthetic payout debit $90.00 · journal missing"
							: "Fixture journal repaired once · synthetic report and model agree"}
				</output>
			</p>
			<p>
				{storageAvailable
					? "The fixture phase is retained for this browser tab across reloads."
					: "Browser session storage is unavailable; this fixture resets on reload."}
			</p>
		</section>
	);
}
