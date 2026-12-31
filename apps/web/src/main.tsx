import { Theme } from "@radix-ui/themes";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import "@radix-ui/themes/styles.css";
import "./styles.css";
import { ActionNotices } from "./components/ActionNotices";
import { ActivityEvidencePanel } from "./components/ActivityEvidencePanel";
import { ActivityPanel } from "./components/ActivityPanel";
import { BucketReportAudit } from "./components/BucketReportAudit";
import { ColumnBackfillPanel } from "./components/ColumnBackfillPanel";
import { ColumnEvidenceLookup } from "./components/ColumnEvidenceLookup";
import { ColumnEvidenceReplay } from "./components/ColumnEvidenceReplay";
import { ContractorMappings } from "./components/ContractorMappings";
import { ExternalObligations } from "./components/ExternalObligations";
import { FailureLabPanel } from "./components/FailureLabPanel";
import { JobCreateForm } from "./components/JobCreateForm";
import { JobsPanel } from "./components/JobsPanel";
import { PayoutQueue } from "./components/PayoutQueue";
import { PublicDemo } from "./components/PublicDemo";
import { ReconciliationPanel } from "./components/ReconciliationPanel";
import { useOperations } from "./hooks/useOperations";
import { request, setOperatorToken } from "./lib/api";
import { formatUsd } from "./lib/money";
import { parseOverview } from "./lib/overview";
import type { Overview } from "./types";

const workspaceLinks = [
	["top", "Overview"],
	["jobs", "Jobs & approvals"],
	["payouts", "Payout queue"],
	["activity", "Activity"],
	["reconciliation", "Reconciliation"],
	["failure-lab", "Failure Lab"],
	["contractors", "Contractors"],
] as const;

function WorkspaceNavigation() {
	const menu = useRef<HTMLDetailsElement>(null);
	const [location, setLocation] = useState(
		() => window.location.hash || "#top",
	);

	useEffect(() => {
		const updateLocation = () => setLocation(window.location.hash || "#top");
		const destination = document.getElementById(window.location.hash.slice(1));
		destination?.scrollIntoView();
		window.addEventListener("hashchange", updateLocation);
		return () => window.removeEventListener("hashchange", updateLocation);
	}, []);

	const links = workspaceLinks.map(([id, label]) => (
		<a
			key={id}
			className="nav-link"
			href={`#${id}`}
			aria-current={location === `#${id}` ? "location" : undefined}
			onClick={(event) => {
				if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
					return;
				if (menu.current) menu.current.open = false;
				document.getElementById(id)?.focus({ preventScroll: true });
			}}
		>
			{label}
		</a>
	));

	return (
		<>
			<nav className="desktop-nav" aria-label="Main navigation">
				{links}
			</nav>
			<details className="mobile-nav" ref={menu}>
				<summary>Jump to</summary>
				<nav aria-label="Main navigation">{links}</nav>
			</details>
		</>
	);
}

function App() {
	const refreshSequence = useRef(0);
	const [overview, setOverview] = useState<Overview | null>(null);
	const [loadError, setLoadError] = useState("");
	const [notice, setNotice] = useState("");
	const [tokenInput, setTokenInput] = useState("");
	const [busy, setBusy] = useState(false);
	const [selected, setSelected] = useState<string[]>([]);
	const [replayOutcome, setReplayOutcome] = useState<"settled" | "returned">(
		"settled",
	);
	const [mappingDrafts, setMappingDrafts] = useState<Record<string, string>>(
		{},
	);

	const refresh = useCallback(async (): Promise<void> => {
		const sequence = ++refreshSequence.current;
		try {
			const data = await request<Overview>("/api/overview");
			if (sequence !== refreshSequence.current) return;
			setOverview(parseOverview(data));
			const due = new Set(
				data.obligations
					.filter(({ status }) => status === "due")
					.map(({ id }) => id),
			);
			setSelected((current) => current.filter((id) => due.has(id)));
			setLoadError("");
			setMappingDrafts((current) =>
				Object.fromEntries(
					data.contractors.map((contractor) => [
						contractor.id,
						current[contractor.id] ?? contractor.columnCounterpartyId ?? "",
					]),
				),
			);
		} catch (error) {
			if (sequence !== refreshSequence.current) return;
			setLoadError(
				error instanceof Error ? error.message : "Could not load operations.",
			);
		}
	}, []);

	useEffect(() => {
		void refresh();
		const timer = window.setInterval(() => void refresh(), 12_000);
		return () => window.clearInterval(timer);
	}, [refresh]);

	const {
		approveJob,
		createJob,
		submitPayouts,
		retryPayout,
		recoverPayout,
		simulateLostResponse,
		simulateMissingLedger,
		resolvePayout,
		syncBatch,
		saveMapping,
	} = useOperations({
		refresh,
		setLoadError,
		setNotice,
		setBusy,
		overview,
		selected,
		setSelected,
		replayOutcome,
		mappingDrafts,
	});

	if (!overview) {
		return (
			<div className="boot-screen">
				<div className="brand-lockup">
					<span className="brand-mark">M</span>
					<span>Money Trace</span>
				</div>
				{loadError ? (
					<p role="alert">{loadError}</p>
				) : (
					<output>Connecting to the local ledger…</output>
				)}
				{loadError === "Operator authorization required." && (
					<form
						onSubmit={(event) => {
							event.preventDefault();
							setOperatorToken(tokenInput);
							setTokenInput("");
							void refresh();
						}}
					>
						<label>
							Local operator token{" "}
							<input
								type="password"
								autoComplete="off"
								value={tokenInput}
								onChange={(event) => setTokenInput(event.currentTarget.value)}
							/>
						</label>
						<button type="submit" className="button primary">
							Unlock local replay
						</button>
					</form>
				)}
				{loadError && (
					<button
						type="button"
						className="button primary"
						onClick={() => void refresh()}
					>
						Try again
					</button>
				)}
			</div>
		);
	}

	return (
		<div className="app-frame">
			<aside className="sidebar">
				<a className="brand-lockup" href="#top" aria-label="Money Trace home">
					<span className="brand-mark">M</span>
					<span>moneytrace</span>
				</a>
				<div className="workspace-chip">
					<span className="workspace-dot" /> LOCAL WORKSPACE
				</div>
				<WorkspaceNavigation />
				<div className="sidebar-bottom">
					<div className="ledger-card">
						<span className="ledger-icon">✓</span>
						<div>
							<strong>Ledger is balanced</strong>
							<small>Every journal entry reconciles</small>
						</div>
					</div>
					<div className="operator">
						<span className="avatar">NO</span>
						<span>
							<strong>Local operator</strong>
							<small>Owner access</small>
						</span>
					</div>
				</div>
			</aside>

			<main className="main-content" id="top" tabIndex={-1}>
				<header className="topbar">
					<div className="breadcrumbs">
						<span>Operations</span>
						<span className="crumb-slash">/</span>
						<strong>Overview</strong>
					</div>
					<div className="topbar-actions">
						<div className={`mode-indicator ${overview.bankMode}`}>
							<span />
							{overview.bankMode === "replay"
								? "Replay mode"
								: "Column sandbox"}
						</div>
						<button
							className="icon-button"
							type="button"
							aria-label="Refresh data"
							onClick={() => void refresh()}
						>
							⟳
						</button>
						<span className="top-avatar">N</span>
					</div>
				</header>

				<div className="page-content">
					<div className="page-heading">
						<div>
							<h1>Good morning, Nirmal</h1>
							<p>Here’s where your contractor payouts stand today.</p>
						</div>
						<button
							type="button"
							className="button primary new-job-button"
							onClick={() => document.getElementById("job-title")?.focus()}
						>
							<span>＋</span> Create a job
						</button>
					</div>

					<ActionNotices
						error={loadError}
						notice={notice}
						onDismissError={() => setLoadError("")}
						onDismissNotice={() => setNotice("")}
					/>

					<section className="summary-grid" aria-label="Account balances">
						<article className="summary-card primary-summary">
							<div className="summary-top">
								<span>Available cash</span>
							</div>
							<output>{formatUsd(overview.balances.availableCash)}</output>
							<div className="summary-foot">
								<span className="positive-dot" /> Cash held in your payout
								account
							</div>
						</article>
						<article className="summary-card">
							<div className="summary-top">
								<span>Ready to allocate</span>
							</div>
							<output>{formatUsd(overview.balances.unallocatedFunds)}</output>
							<div className="summary-foot">
								Customer funds not yet assigned
							</div>
						</article>
						<article className="summary-card">
							<div className="summary-top">
								<span>Contractor payables</span>
							</div>
							<output>
								{formatUsd(overview.balances.outstandingPayables)}
							</output>
							<div className="summary-foot">Approved work awaiting payment</div>
						</article>
						<article className="summary-card">
							<div className="summary-top">
								<span>In transit</span>
							</div>
							<output>{formatUsd(overview.balances.moneyInTransit)}</output>
							<div className="summary-foot">Submitted to the payment rail</div>
						</article>
					</section>

					<section
						className="work-grid"
						id="jobs"
						tabIndex={-1}
						aria-label="Jobs and approvals"
					>
						<JobCreateForm
							contractors={overview.contractors}
							busy={busy}
							onCreate={createJob}
						/>
						<JobsPanel
							jobs={overview.jobs}
							busy={busy}
							onApprove={(jobId) => void approveJob(jobId)}
						/>
					</section>

					<PayoutQueue
						bankMode={overview.bankMode}
						obligations={overview.obligations}
						selected={selected}
						busy={busy}
						replayOutcome={replayOutcome}
						onSelectionChange={setSelected}
						onReplayOutcomeChange={setReplayOutcome}
						onSubmit={() => void submitPayouts()}
						onRetry={(obligationId) => void retryPayout(obligationId)}
						onRecover={(attemptId) => void recoverPayout(attemptId)}
						onSimulateLoss={(obligationId) =>
							void simulateLostResponse(obligationId)
						}
						onSimulateMissingLedger={(obligationId) =>
							void simulateMissingLedger(obligationId)
						}
						onResolve={(attemptId, result) =>
							void resolvePayout(attemptId, result)
						}
					/>

					<section className="lower-grid">
						<ActivityPanel
							batches={overview.batches}
							bankMode={overview.bankMode}
							busy={busy}
							onSync={(batchId) => void syncBatch(batchId)}
						/>
						{overview.bankMode === "column" && (
							<>
								<ColumnBackfillPanel />
								<ColumnEvidenceLookup />
								<ActivityEvidencePanel />
							</>
						)}
						<ContractorMappings
							bankMode={overview.bankMode}
							contractors={overview.contractors}
							drafts={mappingDrafts}
							busy={busy}
							onDraftChange={(contractorId, value) =>
								setMappingDrafts((current) => ({
									...current,
									[contractorId]: value,
								}))
							}
							onSave={(contractor) => void saveMapping(contractor)}
						/>
					</section>

					<ExternalObligations />
					<FailureLabPanel enabled={overview.bankMode === "replay"} />
					<ReconciliationPanel />
					<BucketReportAudit />
					<div className="panel">
						<ColumnEvidenceReplay />
					</div>

					<footer className="page-footer">
						<span>
							<span className="footer-dot" /> Ledger healthy{" "}
							<span className="footer-divider">·</span> Last synced just now
						</span>
						<span>
							USD · Local operator <span className="footer-divider">·</span>{" "}
							<a href="#top">Documentation</a>
						</span>
					</footer>
				</div>
			</main>
		</div>
	);
}

const root = document.getElementById("root");

if (!root) throw new Error("Missing app root.");

createRoot(root).render(
	<Theme accentColor="blue" grayColor="slate" radius="small" scaling="100%">
		{import.meta.env.PROD ? (
			<PublicDemo />
		) : new URLSearchParams(window.location.search).get("demo") === "column" ? (
			<main className="main-content column-evidence-demo">
				<h1>Money Trace</h1>
				<p>Public demo · synthetic data · no provider connection</p>
				<ColumnEvidenceReplay fixtureOnly={import.meta.env.PROD} />
			</main>
		) : (
			<App />
		)}
	</Theme>,
);
