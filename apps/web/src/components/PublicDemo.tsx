import { AccountReportDemo } from "./AccountReportDemo";
import { BookHoldDemo } from "./BookHoldDemo";
import { ColumnEvidenceReplay } from "./ColumnEvidenceReplay";
import { FixtureJobConsole } from "./FixtureJobConsole";
import { HeldAchDemo } from "./HeldAchDemo";
import { InboundAchDemo } from "./InboundAchDemo";
import { SyntheticBatchDemo } from "./SyntheticBatchDemo";
import { SyntheticFailureLab } from "./SyntheticFailureLab";
import { SyntheticPayoutJourney } from "./SyntheticPayoutJourney";
import { SyntheticPreflight } from "./SyntheticPreflight";
import { SyntheticRepairLab } from "./SyntheticRepairLab";
import { TargetedReturnDemo } from "./TargetedReturnDemo";

// Each mounted instance is a separate, ephemeral model; it never calls the API.
export function PublicDemo() {
	return (
		<main className="main-content column-evidence-demo">
			<h1>Money Trace</h1>
			<p>Public demo · synthetic data · no provider connection</p>
			<SyntheticPayoutJourney />
			<FixtureJobConsole />
			<SyntheticBatchDemo />
			<SyntheticRepairLab />
			<SyntheticPreflight />
			<ColumnEvidenceReplay fixtureOnly />
			<SyntheticFailureLab />
			<TargetedReturnDemo />
			<HeldAchDemo />
			<InboundAchDemo />
			<BookHoldDemo />
			<AccountReportDemo />
		</main>
	);
}
