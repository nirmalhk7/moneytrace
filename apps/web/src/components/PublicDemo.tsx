import { AccountReportDemo } from "./AccountReportDemo";
import { BookHoldDemo } from "./BookHoldDemo";
import { CloseReview } from "./CloseReview";
import { ColumnEvidenceReplay } from "./ColumnEvidenceReplay";
import { DailySummaryDemo } from "./DailySummaryDemo";
import { FixtureJobConsole } from "./FixtureJobConsole";
import { HeldAchDemo } from "./HeldAchDemo";
import { InboundAchDemo } from "./InboundAchDemo";
import { ReceivingNumberDemo } from "./ReceivingNumberDemo";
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
			<p>
				Follow a contractor payout from approval to ACH return. Inspect the
				ledger entries and reconcile the payout against a sample bank report.
			</p>
			<p>
				<a
					className="demo-guide-link"
					href="https://github.com/nirmalhk7/moneytrace/blob/main/docs/column-demo.md"
				>
					Read the payout walkthrough
				</a>
			</p>
			<SyntheticPayoutJourney />
			<CloseReview />
			<FixtureJobConsole />
			<SyntheticBatchDemo />
			<SyntheticRepairLab />
			<SyntheticPreflight />
			<section aria-labelledby="desk-demo-title">
				<h2 id="desk-demo-title">Synthetic exception desk</h2>
				<p>
					The following case replays a $90 settlement and late return. Funding
					attribution and a replacement payout are unknown in this fixture. No
					payout is authorized.
				</p>
				<ColumnEvidenceReplay fixtureOnly />
			</section>
			<SyntheticFailureLab />
			<TargetedReturnDemo />
			<HeldAchDemo />
			<InboundAchDemo />
			<BookHoldDemo />
			<AccountReportDemo />
			<DailySummaryDemo />
			<ReceivingNumberDemo />
		</main>
	);
}
