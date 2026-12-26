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
case resolution, and export need a separate implementation. An imported row
remains unresolved.
