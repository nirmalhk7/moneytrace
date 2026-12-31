# Money Trace for Column

**Current boundary:** the public deployment serves synthetic browser-only
fixtures and rejects all API requests. Column-backed startup and the smoke CLI
are disabled pending authenticated operator controls and verified isolated
sandbox entities. Descriptions of Column-mode routes below document
implementation and mocked tests, not currently enabled operation.

The public held ACH walkthrough is a browser-only model. It does not verify
Column settlement or send requests. A held credit is reserved, while clearing
begins initiation and cancellation releases the hold; consult the [Column
held ACH reference](https://docs.column.com/api/ach-transfer/clear-a-held-ach-transfer/)
for provider behavior.

The local integration treats rate-limited write outcomes as unknown and requires
an explicit same-attempt recovery after checking current obligation and review
state. Sync and event application require the original sandbox credential and
account evidence. Events saved before credential scoping have unknown provenance
and are not automatically reapplied. Lookup and activity exports expose only
selected review fields; a complete page is not proof of provider completeness.

A contractor payout appears settled. The next day a return arrives. The event
feed also delivers an older submission and retries the settlement and return.
Money Trace keeps the provider timeline separate from delivery order, reconciles
each movement against the corresponding report row, and shows what happened to
the contractor payable.

## Run the demo

After cloning and running `pnpm install --frozen-lockfile`, run
`pnpm demo:column`. This starts the web app and opens
`http://127.0.0.1:5173/?demo=column` when port 5173 is free. For another port,
use the local URL printed by Vite and add `?demo=column`.
Choose **Run synthetic walkthrough**. Below it, use **Synthetic funding and
reserve** to compare pending, available, and returned funding; on available,
simulate a hold, cancellation, and payout. The demo needs no PostgreSQL, Column
key, or network requests to Column. The funding and reserve amounts are an
in-memory model, not application journal entries.

For the actual PostgreSQL journal, follow the repository's
[local setup](../README.md#run-locally), open **Failure Lab**, and choose
**Return after settlement**. The lab runs a $100 job with a $90 payout and a $10
platform fee. In the Payout case file, switch among **Clean settlement**,
**Duplicate settlement**, and **Late return** to inspect recorded checkpoints
from that run. The export contains the complete case. Download the incident
evidence and run
`pnpm evidence:verify /path/to/incident-evidence.json`.

## 90-second narration

- **0–15s. Match settlement.** “This marketplace owes a contractor $90. Here
  are the Column-shaped settlement event, transfer ID, and matching $90 debit.”
- **15–30s. Observe late return.** “The return is now visible with reason R02.
  The original report only covers settlement. Here’s the missing return row.”
- **30–50s. Replay delayed and duplicate events.** “Compare delivery order
  with the provider timeline. Submission arrived late, and both terminal events
  were redelivered. Three distinct events still describe the same return.”
- **50–65s. Compare updated report.** “The return row corroborates the $90
  credit against the same account. The two correlated rows net to zero.
  The downloaded trace includes event IDs and report row numbers.”
- **65–90s. Open Failure Lab and inspect the journal.** “Switch from Clean
  settlement to Duplicate settlement. Bank cash stays at $9,910. After the
  late return it’s back at $10,000, the $90 payable is due, and the $10 fee
  is intact. One return journal explains the change. The exported evidence
  can be verified offline.”

## Recruiter note draft

Hi Column team,

I built Money Trace to demonstrate a payout exception end to end. A contractor’s
$90 ACH payout settles, returns the next day, and receives duplicate and delayed
events. The walkthrough shows what changed at the bank, what the report can
corroborate, and why the local ledger reopens exactly one payable. The demo
runs with synthetic data and no credentials.

My payments and backend experience at Visa drew me to the systems problems
behind this workflow. Column’s Software Engineer role is a strong fit for that
interest. The Applied AI role’s focus on making financial infrastructure easier
for customers is relevant too. This project shows how I approach that work with
deterministic, inspectable evidence for each result.

[Money Trace](https://github.com/nirmalhk7/moneytrace) ·
[Column roles](https://column.com/careers/)

## Engineering brief

- **Evidence and application.** The browser compares the selected ACH credit
  against Column event JSON and the bank transaction report. It records provider
  event time, input order, duplicate IDs, conflict reasons, signed USD amounts,
  account IDs, and report row numbers. The isolated lab additionally records
  synthetic delivery timestamps, processes the fixed sequence through the
  existing replay inbox and payout service, and exports observed ledger lines.
- **Fail closed on contradictory evidence.** Conflicting copies of an event ID
  cannot establish state. Wrong accounts, unexpected signs or amounts, multiple
  candidate rows, and unsupported lifecycle transitions remain visible for
  review. Missing means missing from the supplied data. The strict one-row
  model covers the demo and flags multi-row or other-bucket movement for review.
- **Verification.** The real ledger test covers a settled $90 payout, exactly
  one $90 return that restores cash and reopens the payable, preserved $10 fee,
  duplicate terminal events, delayed submission, and immutable run evidence.
  The verifier rejects a modified return posting amount or missing version 2
  replay evidence. It establishes internal consistency. Original webhook
  signatures, report completeness, and provider authenticity are outside this
  offline check.
- **Scope.** The audit comparator accepts files, including webhook delivery
  history and event arrays, without calling Column. The fixed lab replays
  events serially in an isolated schema. The separate sandbox webhook receiver
  and event backfill are tested with mocked boundaries; their integration with
  an authenticated Column sandbox has not been verified.

## Column capability matrix

Official documentation initially reviewed December 21, 2026; the additions
below were checked December 24, 2026.

| Capability | Coverage |
| --- | --- |
| [ACH states](https://docs.column.com/ach/notifications-and-states), [transfer object](https://docs.column.com/api/ach-transfer/ach-transfer-object) and [events](https://docs.column.com/working-with-the-api/events-and-webhooks/) | Used and tested offline. Synthetic outgoing credit settlement and R02 return payloads, delayed delivery, duplicate event IDs, and bank-account and transfer references. |
| [Reporting](https://docs.column.com/guides/reporting/) | Used and tested offline. USD `bank_account_transaction` JSON with signed `available_amount`, bank account, transaction ID/type, and effective time. |
| [Idempotency](https://docs.column.com/working-with-the-api/idempotency/) | Existing replay recovery reuses the request key. The incident suite also exercises that flow. Provider-side behavior was not exercised for this change. |
| [List events](https://docs.column.com/api/events/list-all-events) and [List webhook events](https://docs.column.com/api/events/list-all-webhook-events) | Sandbox-key-guarded event backfill pages a fixed window for one payout with a durable cursor. Pagination is mocked in tests; authenticated provider behavior and completeness remain unverified. A webhook-event-only backfill is not implemented. |
| [ACH returns](https://docs.column.com/api/ach-transfer/list-all-ach-returns/), [balance history](https://docs.column.com/api/bank-account/get-bank-account-summary-history), and [statements](https://docs.column.com/guides/statements/) | Documented independent sources for resolving difficult cases. This payout-level demo uses the more direct transaction report and event evidence. |
| [Sandbox](https://docs.column.com/guides/sandbox-and-testing/) | Documented isolated `test_` keys, settlement simulation, and four simulated return codes. No authenticated run. For later testing, model forced settlement and R02 as separate sandbox transfers. Pricing, eligibility, and quotas remain unverified. |

## Current boundary and audit notes

The project only permits outbound ACH requests with a syntactically valid
`test_` key. The provider uses the same hostname for sandbox and live keys;
this local guard does not prove that a key is valid or that a sandbox account
is enabled. Tests use mocked HTTP responses, not authenticated Column access.
A submitted request records its first possible submission time and original
parameters before the network call. Recovery is blocked after 29 days, or when
that timestamp or request snapshot is absent. Rate-limited writes are not
retried automatically: a 429 remains unknown until an explicit same-attempt
recovery checks current review and eligibility state. A stale
`submitting` claim can be recovered after five minutes with the original
key and request; fencing prevents a delayed old response from posting twice.
Cross-mode recovery and resolution are refused. Older attempts with ambiguous
provider identity, missing credential fingerprint, or missing first-send
evidence require manual investigation. A changed sandbox key also blocks retry,
because its idempotency scope cannot be assumed to match the original key.

Column documents [returns after completion](https://docs.column.com/working-with-the-api/events-and-webhooks/)
as rare (R06 or R31). Completed payouts remain eligible for manual sync. Return
codes are extracted from nested `return_details`, and missing codes remain
unknown; conflicting codes require review. Before posting, sync checks the
transfer ID, bank account, amount, USD currency and credit direction against
the stored request; missing or contradictory evidence is held for manual review.
This polling path is separate from the durable webhook inbox and explicit,
paginated backfill. Recent completed batches can be synced from activity; an
older batch can be synced by its saved batch ID.

| Capability | Current implementation and limits |
| --- | --- |
| [Entities](https://docs.column.com/data-models/entity/), [accounts](https://docs.column.com/data-models/account/) and [counterparties](https://docs.column.com/data-models/counterparty/) | Existing payout setup accepts IDs. There is no automated read-only preflight or simulated entity and account provisioning. Sandbox documentation describes auto-verification; access, quotas and pricing remain unverified. |
| [Two-legged ACH](https://docs.column.com/guides/two-legged-transactions/) | Failure Lab runs an isolated PostgreSQL replay: pending and returned funding cannot approve the job, while matched settlement permits a replay payout. Journals and balance checkpoints are saved as evidence; no provider request occurs. Pricing and eligibility unknown. |
| [Book transfers and holds](https://docs.column.com/guides/book-transfers-and-holds/) | Failure Lab writes separate available, holding and reserve journal lines in isolated replay schemas, demonstrating hold, cancellation and full clear. No Column request occurs. Incoming external ACH debits can draw held funds. Pricing and eligibility unknown. |
| [Events, webhook signatures and delivery history](https://docs.column.com/working-with-the-api/events-and-webhooks/) | Sandbox-only raw-body intake and paginated event backfill persist evidence and apply matching payout changes transactionally. A read-only lookup saves one delivery-history response for a known event. Published delivery examples omit a usable delivery cursor and completeness flag, so absent evidence is explicitly uncertain. Authenticated behavior remains unverified. |
| [ACH returns](https://docs.column.com/api/ach-transfer/list-all-ach-returns/) | Read-only lookup saves matching return observations for a known payout without changing the ledger. The published return object omits a return ID for the documented pagination cursor; more pages are marked uncertain. NOC and disputed-return evidence is quarantined for manual review; no provider dispute action or automatic beneficiary change is made. |
| [Transaction reports](https://docs.column.com/guides/reporting/) and [activities](https://docs.column.com/api/bank-account/list-bank-account-activities/) | A local JSON audit checks four signed buckets and optionally compares matched payout journal deltas. Locked remains unresolved: the operator ledger has no locked-balance account. A sandbox-key-guarded, local-only activity collector pages using documented activity IDs. Activity postings differ from report rows, may be rolled up, and are eventually consistent. The activity response wrapper is based on a secondary integration example; authenticated Column behavior remains unverified. |
| [Simulation](https://docs.column.com/guides/sandbox-and-testing/) | Funding, settlement and selected return simulations are documented; none were executed against Column in this change. Access, pricing and quotas are unverified. |
| [Wires](https://docs.column.com/domestic-wire/), [realtime payments](https://docs.column.com/realtime-payments/), [checks](https://docs.column.com/checks/), [cards](https://docs.column.com/card-issuing/), [loans](https://docs.column.com/loans/) and [local transfers](https://docs.column.com/local-transfers/) | Outside the contractor ACH workflow; availability, eligibility and pricing have not been verified. No provider behavior is claimed. |

## Event intake and ledger-backed lab

In replay mode, open **Failure Lab → Run ledger-backed funding lab**. The run
uses two disposable PostgreSQL schemas, saves immutable replay evidence, and
shows pending, available, holding and reserve balances. One case cancels a
hold and clears another book transfer before a $70 simulated payout; a second
case returns funding and ignores a delayed settlement. No operator ledger or
Column account is changed. Download the journal evidence from the panel.

The optional local webhook receiver is `POST /api/column/webhook`. It requires
`BANK_MODE=column`, a `test_` API key, `COLUMN_WEBHOOK_ENDPOINT_ID`, and
`COLUMN_WEBHOOK_SECRET`. It checks the endpoint ID and an HMAC-SHA256 hex
signature over the unmodified body before parsing. Event insertion and payout
journals commit together; repeated IDs with different payloads are recorded as
disputed and block further payout action until manual investigation. Events
held for review also block a new payout for the affected obligation. A
conflict arriving after an earlier event was applied does not undo that journal.
Immediately before a queued payout starts, submission holds the obligation
lock and rechecks review evidence. Once a provider request has started, later
evidence cannot recall it; the attempt remains reserved and must be reviewed.
A return received before settlement is held for review and applied only when
strictly earlier matched settlement evidence arrives. Other ambiguous states,
NOCs and return disputes are stored for review without a financial posting.

In Column mode, **Recover event evidence** creates a fixed UTC-window backfill
for a known payout and fetches one page per click using a sandbox-key-guarded
`GET /events`. The run ID and cursor are durable; retrying a page after a crash
is idempotent. A completed cursor means the requested API pages ended, not
that the provider supplied all evidence. This local app has no operator
authentication; do not expose these endpoints publicly. No authenticated
Column webhook, backfill or settlement was exercised in this change.

In Column mode, **Inspect returns and delivery attempts** creates a durable
read-only lookup for a known payout and fetches the first provider page. Return
lookup uses a fixed UTC window and retains only the selected transfer. Delivery
lookup requires an event already associated with that transfer. Backfill review
shows return codes and the NOC change code without beneficiary account details.
Both lookups and event backfill require the original sandbox credential
fingerprint; legacy
attempts without one cannot use these paths. A matching or incomplete return
lookup is conservatively quarantined for manual review before a new payout or
automatic ledger resolution. The local UI displays the evidence but lacks an
authenticated review decision or a way to release this quarantine. The
published return and delivery object examples omit the identifiers required by
their documented cursor parameters, and the delivery example omits `has_more`;
the run is uncertain when continuation or exhaustion cannot be established.
Mocked tests exercise these contracts; no authenticated lookup was performed.

Use **Check four balance buckets** with a JSON transaction report, account ID,
trusted opening balances, and an explicit half-open timestamp window. Rows must
be in chronological order and contain all four signed changes and balances.
Equal timestamps, duplicate rows and inconsistent arithmetic are flagged. The
report timezone determines the intended boundaries; enter those boundaries
with the correct UTC offsets. This local arithmetic check cannot establish
provider authenticity, report completeness, or the exact order of equal-time
rows. **Compare payout journals locally** compares signed available, pending
and holding deltas only where the transfer, account, currency, stage, original
sandbox key and single journal match. Duplicate rows and disputed evidence
remain unresolved. Locked remains unresolved: no account-scoped locked ledger
mapping exists. Matching a journal delta does not reconcile account-wide
balances or authorize a payout or repair.

For local activity evidence, set `LOCAL_EVIDENCE_TOOLS=true` on the loopback
server in Column sandbox mode. The serverless entry point never enables this
option. **Inspect account activities** starts from a known payout, limits the
window to 31 days, fetches at most 100 rows per page, and persists a cursor and
up to 10,000 rows. A page and its cursor commit together; repeated or malformed
pages do not advance. A capped run is partial. Export reads a consistent
snapshot, including its status. Even a completed cursor is not proof that
eventually consistent activities have arrived. The official docs define the
cursor and row fields; the JSON response envelope is from a secondary source
and has only been tested with mocks.

Backfill and lookup panels export their visible review evidence without
clearing any quarantine. The application has no authenticated operator
identity or authorization, so it does not offer an approval or release action.
Do not expose this local app publicly; provider sandbox keys do not authenticate
operators. The exports do not establish provenance or imply disputed funds are
safe. No authenticated Column activity, report or review was exercised.
