# Personal hub

The one record other Personal apps read. First part: **Health** at `/health/`.

- What you use, how you take it, when it runs out, when to order it and where; one record per profile. The example profile shows made-up items only.
- Two stock views: what is really in the house, and what the pharmacy thinks. One tap notes a dose taken, extra or skipped; stock follows that log, else the average use.
- Reordering keeps 30 days in hand on top of delivery time; pharmacy items also keep the pharmacy's date.
- Price per day and month, deals such as 1+1 and 2+1, and a shopping list with the cheapest split over shops including shipping. Nothing is ordered for you.
- Ingredients added up across all items against [EFSA's adult upper levels](https://www.efsa.europa.eu/sites/default/files/2024-05/ul-summary-report.pdf). Cautions and interactions are shown only with a source. This is not medical advice.
- Private intake and research files (the profile's `intake/` folder) can be previewed and brought in, without duplicates, and the list saved as a file. Places are added to Home Inventory.
- Calendar file with the order days; English and Dutch.
- Health documents from the Documents app, by sender (labels only, read-only).
- Data: `profiles/<name>/health.db` in the Personal user data folder, never in the repository.

- One search over planner, finance, documents, bookkeeping, home inventory and the shared records, 25 results a page; each app reads its own files, read-only (`POST /api/hub/search`). Splitter, resume, workshop and app inventory are listed as not searched.
- Your other apps: how much each holds and what is coming up (tasks, document deadlines, costs, reorders). Counts and dates only; each app reads its own data through `lib/provider.mjs`, read-only (`GET /api/overview`).
- Shared records, one `hub.db` per profile: organisations and their spellings, products and price history, category names, links between records and shared values, with export and import. Names found in Finance and Documents are suggested and saved only when you say yes. Other apps offer these names while you type.

Not built yet: encrypted notes, one shared profile list.

Test: `node --test personal/hub/tests/*.test.mjs`

It is mounted by the Personal tray and uses the shared library, so it runs inside [or1n's web apps](https://github.com/or1n/or1ns-web-apps), not on its own. Data stays on the PC that runs it.

Licensed under the [Apache License 2.0](LICENSE).
