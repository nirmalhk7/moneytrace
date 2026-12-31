# External obligations work in progress

The local operator console accepts synthetic external obligation records and
lists them as awaiting evidence. A source and external ID identify each record.
Reimporting identical details returns the existing record. Changing an account,
beneficiary, amount or currency under that identity returns a conflict. Records
are append-only.

For the local replay API, open External obligations and use the import form.
Use fictional references only. An identical import is safe. The API is available
through the existing local operator security modes. The hosted demo's API
continues to return 404.

This slice does not create a payable, allocate funds, authorize a payout, or
establish that money has arrived. Funding and payout evidence, source corrections,
and case resolution need a separate implementation. The exception desk
provides a read-only case export. An imported row remains unresolved.

## Exception desk

Open a case to link an imported settlement report by report ID and row number.
The link preserves a snapshot of that row, including its account, transfer ID,
type and signed amount. The case displays an account conflict when the report
row names a different account. Download the JSON case file to inspect its source
row and recorded dispositions. Reopen the case to review its disposition
history. A disposition is either wait or escalate and
does not clear the case or change an obligation, attempt or journal.

Links are operator-supplied associations, not proof of a funding allocation.
All cases remain unresolved, including when the report account matches. The
existing ledger has aggregate bank cash and no bank-account dimension on its
journal lines. Establishing payout eligibility requires a transactional
account-scoped funding, reservation, attempt and journal design across every
payout entry point. Global ledger balances cannot establish it.

Each export reads the obligation, report links, notes and activity in one
read-only database snapshot. Refresh after a concurrent update to see the
new revision. Expand a shared citation to see the other source and external
ID pairs that cite the same report ID and row number. A split can legitimately
use one row for several obligations. The count makes no allocation decision.

The public demo reuses the existing synthetic $90 settlement and late-return
case. Its funding attribution and replacement payout are unknown. It makes no
API calls and does not authorize a payout. See
[the Column walkthrough](column-demo.md) for the replay and verification.

## Review synthetic account activity

Open a synthetic $90 obligation and select the debit fixture. Record a wait
disposition, then review the debit and later return fixture. The second
revision shows both signed postings, skips the repeated posting and flags the
equal debit on a different account. Partial pages, rolled-up batches and
amount conflicts have separate fixtures. The case remains unresolved throughout.

To check an account mismatch, choose **$90 debit with a return on another
account**.
The repeated return is counted once and flagged as belonging to another account.
Record an escalation, then select **$90 debit and later return** to review the
correct account. Each fixture has its own revision. Reviewing either again
reuses its revision and leaves the original escalation in place.

The case JSON includes versioned fixture inputs, the review result and the
revision selected for each disposition. Repeating the same decision and note
for the same revision returns the existing result. Selecting a different
revision preserves the earlier decision. Activity review uses generated test
data and makes zero provider requests. Running balances are included for
context. Funding attribution remains unknown.

## Compare a synthetic reporting day

Open **Compare a synthetic daily summary** in the public demo or below the
local balance audit. The example uses its own synthetic rows, independently
specified summary and opening amounts. It never reads an uploaded file.
The reporting date and time zone travel with the summary fixture. In this
model credits are positive and debits are negative, in cents.

Omitting a debit and matching return preserves the closing balance but
changes the transaction count and both signed totals. Changing both amounts
preserves the count as well. Compare all 17 fields to see the differences
across available, pending, locked and holding balances. Missing inputs,
ambiguous timestamps and rolled-up activity leave the check unverified.
Aggregate agreement cannot prove completeness or identify a payment.
