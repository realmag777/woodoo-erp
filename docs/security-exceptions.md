# Security exceptions

High or critical `npm audit` advisories that are accepted for now (DIRECTRICES 14.8).
`npm run security` reads the table below and fails on any high or critical advisory that is not
listed here, and on any listed advisory whose review date has passed.

Rules:

- One row per advisory and package. `Advisory` is the GHSA id from the advisory URL
  (`https://github.com/advisories/GHSA-…`).
- `Reason` says why it cannot be fixed now and why it is not exploitable in WooDoo.
- `Review by` (YYYY-MM-DD) is at most 90 days ahead. After that date the advisory blocks again.
- Remove the row as soon as the advisory is fixed; the check warns about stale rows.

<!-- exceptions:start -->

| Advisory | Package | Reason | Review by |
| -------- | ------- | ------ | --------- |

<!-- exceptions:end -->
