# Plan: known bugs, then the device list

A working document; delete it when the work is done. AGENTS.md's rules apply throughout.

**Decided 2026-12-27:** sync stays on GitHub. The move to S3-compatible storage was dropped, because Cloudflare R2 has no hard spending limit and GitHub already works.

Each step ends with `check` and `build` passing, docs updated, a summary and a suggested commit message.

## Done, awaiting review

- Seven data-loss fixes: repeats, merged accounts, two tabs, changes saved during encryption, connecting twice, double submit, misplaced commas. **Still to check by hand:** two real browser tabs.
- Wrong numbers and dates: budgets of merged categories, an app left open, resuming a paused repeat, long daily repeats.

After deploying, update every device: an old version can still overwrite edits to repeat entries.

## 1. Broken screens and lost input

- Empty small-purchase thresholds stop the dashboard from opening (`src/ui/charts.js`).
- A background sync discards unsaved text in Settings.

## 2. Sync and offline

- Unreadable sync files are marked as seen and never retried; nothing in the app calls `forgetRemote()`.
- `public/sw.js` caches a new page before its assets, so an interrupted update can break offline use.
- Bulk recategorise writes `splits` without `amount` and `refund` (`setCategory` in `src/core/entries.js`), against the `TOGETHER` rule.

## 3. Device list

**Confirm the design with the owner before building.**

**Problem:** clearing browser data or reinstalling loses the device id, so joining again registers a new device. Old ones pile up, and the app can't show, rename or remove them.

**Rules**

- Never delete a device's folder: new devices rebuild the book from all of them.
- Never reuse an old id when joining again: a device skips its own folder when pulling, and its file numbers would clash.

**Design**

- A Devices list in Settings: name, "This device", and the time of its latest known change.
- **Rename** writes the `device` record's `name`.
- **Remove from list** writes a normal delete for the `device` record. Entries stay, and notes can still say "iPhone (removed)".
- **After joining,** offer "Does this replace one of them?" and remove the chosen one. Never decide by matching names.
- **Erase this device** first tries to remove itself from the list and sync; erasing must still work if that fails.
- Say plainly that removing is only tidying. For a lost device, revoke its GitHub token.

**Tests:** a removed device's entries remain, including on a device that joins later; its name still shows in notes; rename syncs; joining as a replacement removes only the chosen device; erase works offline.

## Needs the owner's decision

- **JSON import.** The export can't be restored in the app. Not in the current phase.
- USAGE.md promises an end date for repeats, but the form has none.

## Known, not planned

- Every change rewrites the whole book; copying it took about 41 ms at 10,000 entries.
- Joining downloads files one at a time and saves progress only at the end.
