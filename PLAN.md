# Plan

A working document; delete it when the work is done. AGENTS.md's rules apply throughout.

**Decided 2026-12-27:** sync stays on GitHub. The move to S3-compatible storage was dropped, because Cloudflare R2 has no hard spending limit and GitHub already works.

Each step ends with `check` and `build` passing, docs updated, a summary and a suggested commit message.

## Done

- Committed in `5bb3b0e`: seven data-loss fixes, and wrong budgets and dates. After deploying, update every device: an old version can still overwrite edits to repeat entries.
- Committed in `4ab0096`: empty small-purchase thresholds, and unsaved Settings text lost to a sync.
- Committed in `8ed0801`: unreadable sync files are retried, app updates are safe offline, bulk recategorise keeps amount and items together.
- Committed: the device list, and an end date for repeats.
- Awaiting review: restoring a JSON export.

## Known, not planned

- Every change rewrites the whole book; copying it took about 41 ms at 10,000 entries.
- Joining downloads files one at a time and saves progress only at the end.
