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

The public demo reuses the existing synthetic $90 settlement and late-return
case. Its funding attribution and replacement payout are unknown. It makes no
API calls and does not authorize a payout. See
[the Column walkthrough](column-demo.md) for the replay and verification.
