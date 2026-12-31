# Money Trace feature parity and sandbox scope

Comparison basis: fetched `origin/main` at
`4aee502304509a339d78eb3ad2f3755cb9aa0c20`, PR #4 at
`817a68a23a10d3bfbda29866722e74c100ec0a9d`, and the current public fixture
implementation. Main and PR #4 are historical source comparisons, not claims
that their unauthenticated operator APIs are safe for public deployment. The
current hosted entry rejects all API requests. `operator-replay` is a
loopback-only, token-gated local replay; default local replay is also
loopback-only but unauthenticated. Neither mode provides tenant isolation.
Column-backed startup and the smoke CLI are disabled pending authenticated
operator controls and verified isolated sandbox entities.

**Terms:** “local replay” means the original PostgreSQL-backed simulation;
“public fixture” means deterministic per-tab browser state, not that replay
database or Column. “Mocked provider” means provider-facing code exercised with
test doubles, not a verified Column sandbox. Free-plan access, quotas, program
enablement, and authenticated behavior have not been established; documentation
of an API alone does not prove those properties.

## Prior dashboard and Failure Lab actions

`Local` means local replay; `Mocked` means provider code tested with doubles.
`Partial` and `Fixture` are browser-only models, not verified provider behavior.

| ID | Action | Main | PR #4 | Public |
| --- | --- | --- | --- | --- |
| 01 | Balances and refresh | Local | Same | Partial |
| 02 | Create and split a job | Local | Same | Partial |
| 03 | List and approve jobs | Local | Same | Partial |
| 04 | Select and batch payouts | Local | Extended | Partial |
| 05 | Settlement and return | Replay | Same | Partial |
| 06 | Recovery and retry | Replay | Extended | Fixture |
| 07 | Missing ledger repair | Replay | Extended | Fixture |
| 08 | Activity and batch sync | Local | Extended | Partial |
| 09 | Counterparty mapping | Local | Same | Fixture |
| 10 | Report import and repair | Local | Same | Partial |
| 11 | Failure Lab and evidence | Replay | Extended | Fixture |
| 12 | Case checkpoints | None | Replay | Fixture |
| 13 | Funding and reserve lab | None | Replay | Partial |
| 14 | Four-bucket audit | Basic | Local | Partial |
| 15 | Event backfill | None | Mocked | Partial |
| 16 | Return and delivery lookup | None | Mocked | Partial |
| 17 | Account activity collector | None | Mocked | Missing |
| 18 | File comparison and export | None | Local | Partial |

### 01. Balances and refresh

**Action:** Overview balances and refresh

**Main:** Local ledger overview, periodic and manual refresh

**PR #4:** Same

**Public:** Modeled cash, reserved, payable, and fee change with the fixed
journey. No remote refresh or multi-job aggregate.

### 02. Create and split a job

**Action:** Create a draft job with title, gross, fee, and multiple contractor
allocations; validate split

**Main:** Local replay/API form

**PR #4:** Same

**Public:** Fixed journey plus editable whole-dollar synthetic gross, fee, and
one allocation with split validation and fictional contractors. Freeform title
and multiple allocations are missing.

### 03. List and approve jobs

**Action:** List drafts and recent approvals, view older jobs, approve

**Main:** Local job list and approval

**PR #4:** Same

**Public:** The fixed journey and editable fixture console each approve one
draft; there is no multi-job list or older-job pagination.

### 04. Select and batch payouts

**Action:** Select multiple due obligations and submit a batch

**Main:** Local replay queue; Column mode could submit with configuration

**PR #4:** Same, with submission identity and quarantine checks

**Public:** One selected synthetic payable can be settled or returned after a
fixture mapping. An independent in-memory batch selects multiple fictional
payables, models each settlement or immediate return, and reconciles its
journal and fixture report. Public provider-backed submission is unavailable.

### 05. Settlement and return

**Action:** Choose replay settlement/return; resolve an attempt

**Main:** Replay controls

**PR #4:** Same

**Public:** Normal settlement and late return are modeled in the fixed
journey. No arbitrary manual status override.

### 06. Recovery and retry

**Action:** Lose response; recover original attempt; retry returned payable

**Main:** Replay recovery and retry

**PR #4:** Same, with stored request/key identity and review checks

**Public:** Fixed lost-response, same-attempt recovery, late return, and
deliberate retry; no provider request or claim of provider idempotency.

### 07. Missing ledger repair

**Action:** Simulate missing ledger; import matching evidence and repair once

**Main:** Local failure control, JSON report import and repair

**PR #4:** Same with additional evidence

**Public:** Fixed missing-journal and repair transitions, including a
synthetic phase retained in the current browser tab across reloads when
session storage is available. It does not execute database repair or accept an
uploaded report.

### 08. Activity and batch sync

**Action:** View recent activity, batches, attempt statuses, provider
reference; sync current or older batch

**Main:** Local activity; provider sync in Column mode

**PR #4:** Same, with late-return monitoring

**Public:** Per-tab synthetic activity log for the fixed journey. Batch
history, provider IDs, and actual sync are absent.

### 09. Counterparty mapping

**Action:** Map contractor to a counterparty ID

**Main:** Local mapping form

**PR #4:** Same

**Public:** The editable fixture console toggles mappings for fictional A/B
contractors; the independent preflight shows mapped/unmapped labels. No
arbitrary account or counterparty IDs are accepted or verified publicly.

### 10. Report import and repair

**Action:** Import transaction JSON, compare rows, inspect
mismatches/duplicates, re-import and repair

**Main:** Local reconciliation workspace

**PR #4:** Same

**Public:** Fixed account-report comparison can hide/restore a return row and
display a mismatch. User file import, persistent report IDs, duplicate
detection, and actual ledger repair are absent.

### 11. Failure Lab and evidence

**Action:** Failure Lab: lost response, missing ledger, late return; inspect
observations/journals and export verifier-compatible evidence

**Main:** Isolated replay runs and downloadable evidence

**PR #4:** Same plus late-return case checkpoints

**Public:** Synthetic case narratives, simplified ledger decision, and
downloadable fixture JSON. The fixture export is **not** the incident
verifier's schema and does not prove a database run.

### 12. Case checkpoints

**Action:** Case checkpoints: clean settlement, duplicate, late return,
event/report trace and export

**Main:** Not on main

**PR #4:** Browser case file and isolated replay case

**Public:** Public case file shows synthetic checkpoints, delayed/duplicate
events, report comparison, and trace download. It is independent of the public
journey's modeled ledger.

### 13. Funding and reserve lab

**Action:** Two-legged funding and reserve lab: run, inspect journals, export

**Main:** Not on main

**PR #4:** Isolated PostgreSQL replay with evidence export

**Public:** Browser-only funding and reserve scenarios with
hold/cancel/payout; no isolated database journal or verifier-compatible
funding export.

### 14. Four-bucket audit

**Action:** Four-bucket report audit and compare matched payout journals

**Main:** Basic settlement-report reconciliation only

**PR #4:** Local file audit plus local provider-scoped journal comparison

**Public:** Fixed account report shows available, pending, holding, and
locked. Available mismatch can be toggled; locked ledger mapping remains
unresolved. No user-file or journal import.

### 15. Event backfill

**Action:** Event backfill: create run, page, inspect and export

**Main:** Not on main

**PR #4:** Sandbox-key-guarded, mocked provider path

**Public:** Synthetic case shows delayed and duplicate event evidence, but no
pageable run or provider backfill. Column mode is disabled.

### 16. Return and delivery lookup

**Action:** Returns and webhook delivery lookup: create, read, advance, export

**Main:** Not on main

**PR #4:** Sandbox-key-guarded, mocked provider path

**Public:** Two fixed targeted-return fixtures, including no evidence. No real
lookup, delivery-history query, or durable cursor.

### 17. Account activity collector

**Action:** Account activity collector: create, read, advance, export

**Main:** Not on main

**PR #4:** Local-only, sandbox-key-guarded collector; mocked response envelope

**Public:** No equivalent collector or activity-file export. The synthetic
journey displays its own activity only.

### 18. File comparison and export

**Action:** Local event/report file comparison and evidence trace download

**Main:** Not on main

**PR #4:** Browser file comparison and synthetic trace

**Public:** Public fixture walkthrough and synthetic trace download; arbitrary
file input is intentionally disabled on the public demo. Local replay retains
file tools.

## Column capabilities relevant to this payout premise

Column's [sandbox guide](https://docs.column.com/guides/sandbox-and-testing/)
describes sandbox keys, isolated provider data, incoming ACH and wire
simulations, outgoing settlement simulations, and selected ACH return cases.
These are documented provider features, **not executed or verified here**. No
real data, funds, identity, onboarding, credentials, paid upgrades, or public
provider writes are in scope.

| ID | Capability | Classification |
| --- | --- | --- |
| C01 | Sandbox identity and keys | Unverified |
| C02 | Outgoing ACH and holds | Fixture |
| C03 | Incoming ACH simulation | Fixture |
| C04 | ACH returns and disputes | Partial |
| C05 | Reversal and timing | Missing |
| C06 | Funding and book holds | Fixture |
| C07 | Events and webhooks | Mocked |
| C08 | Activities and reports | Partial |
| C09 | Unified transfer listing | Missing |
| C10 | Synthetic wire funding | Future |
| C11 | Realtime and checks | Outside |
| C12 | Cards, loans, FX and local | Outside |
| C13 | Real identity and live banking | Excluded |

### C01. Sandbox identity and keys

**Capability and source:** Sandbox key isolation, permissions, test accounts
and counterparties: [sandbox][doc1], [key security][doc2], [accounts][doc3],
[counterparties][doc4]

**Treatment:** Syntactic test-key guard and mocked provider paths exist; fixed
public preflight does not verify a provider object. No authenticated sandbox
or safe entities have been verified.

**Classification:** Useful but unavailable until an isolated operator
environment is verified.

### C02. Outgoing ACH and holds

**Capability and source:** Outgoing ACH credit, states, hold/clear/cancel,
idempotent recovery: [ACH states][doc5], [idempotency][doc6]

**Treatment:** Public fixed payout and held-credit models; local replay plus
mocked provider code. Provider writes are disabled.

**Classification:** Covered as fixtures; actual sandbox unverified.

### C03. Incoming ACH simulation

**Capability and source:** Incoming ACH credit/debit and settlement
simulation: [sandbox guide][doc1]

**Treatment:** Browser-only $30 incoming credit/debit and modeled
processing/return. Timing and eligibility are explicitly simplified.

**Classification:** Useful fixture; real simulation not executed.

### C04. ACH returns and disputes

**Capability and source:** ACH return codes, targeted return lookup,
notification of change and disputes: [returns][doc7], [get return][doc8]

**Treatment:** Fixed R02/no-evidence lookup and late-return case; mocked
return-list/NOC review and quarantine exist in source. No provider dispute or
return filing is exposed.

**Classification:** Partially covered as fixtures/mocks; real lookup and
return filing unavailable.

### C05. Reversal and timing

**Capability and source:** ACH reversal, same-day timing and international
ACH: [ACH states and timing][doc5], [reversals][doc9]

**Treatment:** No reversal, same-day cutoff, or international ACH workflow.
The fixed USD cases do not represent these rules.

**Classification:** Potentially relevant exceptions; not implemented or
provider-verified.

### C06. Funding and book holds

**Capability and source:** Two-legged funding and book transfer holds,
resizing, partial clear, cancel: [two-legged][doc10], [book holds][doc11]

**Treatment:** Browser funding, reserve, resize and partial-clear models;
separate local replay ledger. Remainder behavior in the public partial-clear
example is labelled a model.

**Classification:** Covered as fixtures/replay; actual sandbox unverified.

### C07. Events and webhooks

**Capability and source:** Events, signed webhook delivery, event
list/backfill and delivery evidence: [events and webhooks][doc12]

**Treatment:** Mocked signature, deduplication, ordering, scoped backfill and
lookup; browser trace uses synthetic events. Webhook intake and provider
collection are disabled in the hosted entry.

**Classification:** Useful, but actual signed provider flow unavailable.

### C08. Activities and reports

**Capability and source:** Account activities, balance buckets,
transaction/summary reports and statements: [reporting][doc13],
[statements][doc14]

**Treatment:** Browser fixed four-bucket exercise; locked ledger bucket
unresolved. Local report analysis and mocked activity collector exist. No
provider report/statement is fetched.

**Classification:** Partially covered; provider report and account-wide
completeness unverified.

### C09. Unified transfer listing

**Capability and source:** Unified transfer listing and filtering: [transfer
API][doc15]

**Treatment:** No cross-rail listing; the local tools use known payout
references.

**Classification:** Useful for wider reconciliation, but not implemented or
provider-verified.

### C10. Synthetic wire funding

**Capability and source:** Wire receipt for synthetic funding: [sandbox
guide][doc1]

**Treatment:** Documented as an incoming simulation; the public demo instead
starts with fixed model balances.

**Classification:** Useful future fixture; sandbox availability and behavior
are unverified.

### C11. Realtime and checks

**Capability and source:** Realtime payments and checks

**Treatment:** Separate rails documented by Column but not needed for this ACH
payout walkthrough; no feature or access verification.

**Classification:** Intentionally outside current premise.

### C12. Cards, loans, FX and local

**Capability and source:** Card issuing, loans, FX/local and international
transfers

**Treatment:** Separate programs, currencies, eligibility and workflows beyond
this contractor ACH demo; not implemented or verified.

**Classification:** Intentionally inapplicable; do not infer free-plan
availability.

### C13. Real identity and live banking

**Capability and source:** Entity verification, real identity, onboarding,
underwriting, real accounts or live transfers

**Treatment:** Excluded by task constraints.

**Classification:** Not safely testable or in scope.

The public demo is a set of independent exercises, not a complete replica of the
original operator console or a simulation of a real bank's state. No item above
should be described as provider-verified without a separate authorized sandbox
run.

[doc1]: https://docs.column.com/guides/sandbox-and-testing/
[doc2]: https://docs.column.com/guides/api-key-security/
[doc3]: https://docs.column.com/data-models/account/
[doc4]: https://docs.column.com/data-models/counterparty/
[doc5]: https://docs.column.com/ach/notifications-and-states/
[doc6]: https://docs.column.com/working-with-the-api/idempotency/
[doc7]: https://docs.column.com/ach/returns/
[doc8]: https://docs.column.com/api/ach-return/get-an-ach-return/
[doc9]: https://docs.column.com/ach/reversals/
[doc10]: https://docs.column.com/guides/two-legged-transactions/
[doc11]: https://docs.column.com/guides/book-transfers-and-holds/
[doc12]: https://docs.column.com/working-with-the-api/events-and-webhooks/
[doc13]: https://docs.column.com/guides/reporting/
[doc14]: https://docs.column.com/guides/statements/
[doc15]: https://docs.column.com/api/transfer/list-all-transfers/
