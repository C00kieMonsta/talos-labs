# Storage workspace

Storage brings the functionality of the local `clean-my-mac` project into Talos. The port uses source revision `8af4946` (version 0.2.3), reviewed on 30 October 2026. The sibling project is not a runtime or build dependency.

Open **Storage** in the main navigation or **Free up storage** in Tasks. The first visit starts a deep scan. Turn off Deep scan to run a quick scan. Moving between Talos sections preserves the current report, selection and latest cleanup receipt in memory. Closing Talos discards them. Capacity refreshes every 30 seconds while Storage is visible, without rescanning files.

## Feature parity

| Source functionality | Talos implementation |
| --- | --- |
| Quick and deep scans, stage limits and partial-result warnings | `src-tauri/src/storage/mod.rs` and `discovery.rs` |
| Codex and Claude transcript discovery | Agent sessions |
| Application, browser, package-manager and build caches | Caches & logs |
| Xcode DerivedData, generated temporary output, project dependencies and build output | Developer files |
| Large files directly in Downloads | Large files |
| Local model data, mobile SDKs, device backups, Docker disks and Git worktrees | Read-only findings |
| Search, category and source filters, size/age/source sorting, per-item and group selection | Storage review controls |
| Recommended and all-eligible selections, bounded to 5,000 items | Selection controls |
| Native folder selection with source protection and overlap checks | Add folder |
| Finder reveal for permitted findings | Per-item Finder action |
| Explicit review, risk acknowledgement and native Trash moves | Review cleanup |
| Successful-item receipts, original locations, partial failures and refreshed capacity | Cleanup result and receipt |
| Physical free, available-for-important-use and reclaimable space | Disk storage overview |
| APFS/Time Machine snapshots, memory use, missing launch-service executables and deleted open files | System insights |
| Read-only `docker system df` breakdown | Docker storage |
| Storage, Time Machine, Login Items, Disk Utility, Docker and Trash shortcuts | Native settings and Finder actions |

## Safety and privacy

Storage scans do not delete files or send paths, names or contents to AI providers. They inspect filesystem metadata, skip symbolic links, and apply the source project's stage, depth, item and time limits. Discovery is bounded to known locations and common project folders. It is not a whole-disk scan.

The native backend stores the scan's authorized paths and fingerprints in a separate in-memory registry. Cleanup receives scan and item IDs, not arbitrary paths. It rejects expired scans, changed fingerprints, unsafe links, overlapping selections and paths outside the allowlist. It repeats source and process checks before moving an item to Trash. Source-bearing folders, repositories, Git worktrees and sensitive application data remain protected. Recent or active data and manual selections require risk acknowledgement.

System insights do not stop processes, remove launch services, prune Docker data or delete snapshots. Trash is never emptied by Talos. Moving files to Trash does not immediately reclaim their disk space. Restoration uses the original paths in the in-memory receipt; Finder Put Back may not be available.

The seven `storage_*` commands are registered in `commands.txt` and allowed only by the main window's capability. The watch webview cannot invoke them. Storage uses no administrator privileges.

## Validation

From `apps/desktop/src-tauri`:

```sh
CARGO_TARGET_DIR=target-check cargo test storage::
CARGO_TARGET_DIR=target-check cargo test --test capabilities_contract
```

From the repository root:

```sh
pnpm --filter @talos/desktop exec vitest run src/storage
```

From `apps/desktop`:

```sh
pnpm exec tsx qa/storage.ts --port 1630 --out /tmp/talos-storage
```

The browser harness uses sample data. It checks navigation, review gating, protected selection, search, system insights, persistent selection, theme isolation and layout. Native safety tests use temporary fixtures. Tests that scan the real home folder remain opt-in.

On Node 26, run the full Vitest suite with `NODE_OPTIONS=--no-experimental-webstorage` so jsdom supplies the browser storage globals. Native folder accounting can be checked without scanning the home folder by setting `TALOS_STORAGE_MEASURE_PATH` and running `cargo test storage::tests::native_folder_accounting -- --ignored --nocapture`.
