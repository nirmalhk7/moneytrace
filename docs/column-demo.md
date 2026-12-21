# Money Trace for Column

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
Choose **Run synthetic walkthrough**. The demo needs no PostgreSQL, Column key,
or network requests to Column.

For the actual PostgreSQL journal, follow the repository's
[local setup](../README.md#run-locally), open **Failure Lab**, and choose
**Return after settlement**. The lab runs a $100 job with a $90 payout and a $10
platform fee. In the Payout case file, switch among **Clean settlement**,
**Duplicate settlement**, and **Late return** to inspect recorded checkpoints
from that run. The switch is read-only. The export contains the complete case. Download the incident evidence and run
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
  events serially in an isolated schema. It does not expose a live webhook
  receiver or promise atomic apply across inbox and ledger writes under a
  crash. A new sandbox connection would require separate account access and
  authorization.

## Column capability matrix

Official documentation reviewed December 21, 2026.

| Capability | Coverage |
| --- | --- |
| [ACH states](https://docs.column.com/ach/notifications-and-states), [transfer object](https://docs.column.com/api/ach-transfer/ach-transfer-object) and [events](https://docs.column.com/working-with-the-api/events-and-webhooks/) | Used and tested offline. Synthetic outgoing credit settlement and R02 return payloads, delayed delivery, duplicate event IDs, and bank-account and transfer references. |
| [Reporting](https://docs.column.com/guides/reporting/) | Used and tested offline. USD `bank_account_transaction` JSON with signed `available_amount`, bank account, transaction ID/type, and effective time. |
| [Idempotency](https://docs.column.com/working-with-the-api/idempotency/) | Existing replay recovery reuses the request key. The incident suite also exercises that flow. Provider-side behavior was not exercised for this change. |
| [List events](https://docs.column.com/api/events/list-all-events) and [List webhook events](https://docs.column.com/api/events/list-all-webhook-events) | Documented backfill APIs. Files can be supplied manually. Authenticated pagination, fetch, and completeness remain unverified. |
| [ACH returns](https://docs.column.com/api/ach-transfer/list-all-ach-returns/), [balance history](https://docs.column.com/api/bank-account/get-bank-account-summary-history), and [statements](https://docs.column.com/guides/statements/) | Documented independent sources for resolving difficult cases. This payout-level demo uses the more direct transaction report and event evidence. |
| [Sandbox](https://docs.column.com/guides/sandbox-and-testing/) | Documented isolated `test_` keys, settlement simulation, and four simulated return codes. No authenticated run. For later testing, model forced settlement and R02 as separate sandbox transfers. Pricing, eligibility, and quotas remain unverified. |
