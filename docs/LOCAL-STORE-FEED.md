# Local store reporting feed

Use **Settings > Store reporting** in the local desktop dashboard. Enter an organization-approved HTTPS JSON feed base address with no query, fragment, credentials, or redirects. Do not enter a web dashboard or share link. The feed must support reads from the local dashboard under the organization's existing browser and network policies. The dashboard sends no credentials or referrer.

The dashboard makes two kinds of GET requests to the supplied address:

- `?view=directory`: `{"version":1,"sourceId":"sample","stores":[{"storeId":"A","name":"Hills","market":"North"}]}`. Return only the directory; omit `rows`.
- `?view=store&store=A`: same version and source ID, exactly one matching store object, plus `"rows":[{"storeId":"A","metric":"open_wip","periodEnd":"2026-12-18","kind":"actual","value":0}]`. Return a complete snapshot for that store. The recognized metrics are `open_wip`, `customer_pay_gross`, and `aftersales_gross`. Keep `actual`, `forecast` and `plan` distinct. Use finite numeric values and ISO calendar dates; a missing value is not zero.

IDs must be stable across refreshes and distinct for same-name stores. A store report from another source, an older or incomplete snapshot, or records for a different store cannot replace the saved copy. Use JSON content type; each response is limited to 2 MB. The source is responsible for authorizing which directory and report it serves. This application does not provide authentication or broaden access to an existing report.

The chosen address and store identity are saved only to the connected Workspace. The dashboard tries to refresh on open and hourly while open. If the source is unavailable, Settings shows the last verified local copy and its dates. This feed does not overwrite the Open RO worklist, manual reports, or the dashboard's main store settings.
