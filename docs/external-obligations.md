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

## Investigate a daily close

Open **Review a daily close** after the public payout journey or below the
operator's four-bucket audit. Choose **One-cent opening gap** and run the
review. Filter to exceptions. The market account's $90 debit and return
cancel. Its 17 current-day checks agree, yet yesterday closed at $1,000.01
and today opened at $1,000.00. Follow the two summary row references.
The reserve account has no transactions and unchanged balances.

Choose **Missing offsetting pair** to see three differences despite an
unchanged closing balance. **Truncated file** stops the review before
account grouping. **Balanced day** restores agreement.

Download the evidence and paste its entire JSON into the input area to
recompute the review. A saved result must match the recomputation, including
key order. This is a consistency check. Anyone can edit the original inputs.
No file provenance, settlement, payment attribution or authorization is proved.

The versioned Moneytrace input is a local fixture format. Use fictional data
only. Start from a preset to edit the previous summary, today's summary and
today's transaction report. Keep the report IDs distinct, dates consecutive,
time zone identical, currency USD and all row fields and counts quoted.
Include all accounts, one summary per account per day, and transaction
rows in chronological order per account. For each prior bucket, check opening
plus signed credits and debits
against closing. This cannot verify the prior day's individual
movements.
Movement rows use UTC timestamps. On an active
account the first running balance less its movement supplies the opening
comparison. On an idle account the prior close supplies it.

The [report metadata](https://docs.column.com/api/reporting/settlement-report-object/)
and [report fields](https://docs.column.com/guides/reporting/) follow Column's
documentation. Moneytrace groups rows locally and uses signed cents.
The packet combines metadata and rows for replay. It is not a native
provider response. No provider access, persistence or journal changes occur.

Version 2 requires an independent `expectedAccounts` roster, matching
`platform_id` and explicit `coverage: "all_accounts"` on each file. These
are local coverage declarations. A v1 packet lacks that evidence. Use
quoted signed 64-bit cents for inputs. Calculations use BigInt.

Choose **Review incoming receipts** and run the close. Both accounts
balance, yet only $60 and $55 match Alder. Another $55 has an unknown
receiving number, $30 has two possible customers, and a separate $30
credit has an offsetting return. A $10 debit shares the
[settled event](https://docs.column.com/ach/notifications-and-states/)
and contributes no credit. Filter to suspense, inspect the source rows
and expected receipt, record a wait or escalation note, then download
and replay the packet. Identical notes for the same action and transfer
are deduplicated. Download before editing inputs or changing samples.

The local directory maps fictional [account numbers](https://docs.column.com/api/account-number/account-number-object/)
to their parent account and customer. A unique mapping and independent
expected receipt must agree for that reporting day. The fixture uses ACH
event names as stage labels. It cannot establish legal ownership, monitor
future returns, reserve money or reconcile journal balances. Notes
remain editable in the local file and cannot clear an exception.

### Follow a receipt into the next close

Record a note on `acht_1` in the March 8 receipt review. Open **Check
the next day for returns**, choose **Load March 9 return**, then
**Compare both days**. The $60 reversal at 04:00 UTC falls at midnight
in New York after the clock change. Inspect the original and return
report IDs, row numbers and signed amounts. Alder’s original $115 remains
in the prior review. The two-day view attributes $55. Missing ownership
evidence or a conflicting return stays in suspense. Record a new note
and export the combined review to retain both histories.

You can also paste a fresh second-day input. The two closes must share
the identical intervening summary (including key order), platform, zone
and roster. Only two consecutive days are supported. The original credit
day supplies the mapping. The paired file is editable and locally
recomputed. It cannot establish finality or prove the reports were complete.
The pooled journal has no account-level bank cutoff, so these comparisons
cover report evidence only.

### Review a directory correction

After comparing both days, open **Correct the original receiving directory**.
Choose **Load March 8 correction** and **Recompute both days**. The fictional
register removes a duplicate assignment for `num_shared`. The original $30
credit now matches Alder. March 8 attribution changes from $115 to $145 and
the total through March 9 changes from $55 to $85. The $60 return still
offsets its credit. Both market account closes remain $1,190 and $1,130.
Assigning `num_unknown` to Clover still leaves a conflict with the expected
`num_b` receipt.

Only replacement mappings for original credit rows are accepted. Include
the matching original scope, source reference and reason. A reused
[account number ID](https://docs.column.com/data-models/account-number/)
with conflicting parent bank accounts holds related receipts across both
days. A correction cannot change the parent, reports or expected receipts.

Download before returning to the original review. The comparison includes
both original histories and the corrected results. A saved comparison
replays against its original packet. Local consistency checks cannot
authenticate an editable fictional register or authorize a payout.
