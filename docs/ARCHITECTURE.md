# Architecture

## Authority and direction

This repository is the public source, clean-install distribution authority, and update authority for the generic Service Operations Dashboard application. The installed Dashboard runs from local files and owns its protected local operational state.

```text
GitHub source
   |
   +-- Publication check
   |
   +-- Stable updater package --------------------+
   |                                              |
   +-- clean-install build -> Release ZIP          |
   |                         -> Pages storefront   |
   |                                              v
   +--------------------------------------> local installation

Dashboard Interface/
├── 00 - OPEN DASHBOARD.html
├── index.html                  (hidden compatibility document when required)
└── System Files/
    ├── index.html
    ├── assets/
    ├── vendor/
    └── Workspace/             (protected operational data)
```

No application path uploads dealership operational data to GitHub.

## Client runtime

The end-user application is browser-only HTML, CSS, and JavaScript. Normal operation requires no Python, Node, PowerShell, EXE, service, registry change, or public runtime service.

A migrated installation preserves the original root `index.html` document path so Edge can retain the browser-local storage context used for the saved folder handle and browser-local state. The visible launcher is `00 - OPEN DASHBOARD.html`; maintained application files are under `System Files/`.

A fresh clean installation launches directly into `System Files/index.html` and uses the extracted installation root as its selected working folder.

## Operational workspace

Protected state is under `System Files/Workspace/`, including data, history, reports/inbox material, Files To Learn, imports/exports, support records, and backups.

Backup storage is managed by bounded automatic retention. Validated full backups are refreshed every 30 days, all are retained for the first 30 days, then one validated monthly recovery point is retained for 12 months, and the newest three full backups are always preserved. A full backup is never pruned unless a newer validated full backup exists. Resolved system-update rollbacks are retained at most 3 / 30 days; restore-safety backups at most 2 / 30 days; automatic pre-change backups at most 50 / 30 days. An interrupted update recovery artifact is treated as active recovery state rather than ordinary backup inventory and blocks another software installation until resolved.

Application updates target `System Files/` but must reject the protected `Workspace/` subtree.

Stable 0.10.17 does not use an owner-designation control. Durable writes require browser-granted read/write access to the connected folder and remain protected by revision checks, recovery journals, and protected-path rules. Independently synchronized copies are not coordinated as a multi-writer database, and OneDrive synchronization is not treated as a distributed lock.

Durable changes are guarded by authority and revision checks and use persistent recovery journals. Failed or interrupted writes/deletes must not falsely advance the store revision.

Supervisor Workbook issuance is recorded in durable recovery state and read back before the workbook is treated as current. Each issued workbook carries a cryptographically random identifier; returned workbooks must match that identifier and current recovery state. Source imports invalidate the prior issuance before changing durable source state. Imports and workbook generation share an exclusive browser lock across tabs and fail closed when that lock is unavailable. State changes are applied to the in-memory model only after verified persistence succeeds.

## Report Inbox classification authority

Report Inbox intake uses the currently connected Workspace and granted write authority as a short-lived capability. Byte reads and report-format classification can await browser file I/O or parser work; a reconnect, permission loss, Watch OFF or simultaneous manual import can invalidate that capability before the await completes. The automatic scanner rechecks eligibility **after reading bytes and after classification** before recording a source path, moving a rejected source to Files To Learn, or entering a report importer. Ineligible scans return without publishing completion or changing the replacement Workspace. This is a scoped scheduler safeguard, not proof that every later importer/storage operation is cancelable.

Files To Learn relocation is a copy → verify → delete transaction. A stale source scan must reject further actions after source-file lookup, learning-folder access, byte reads, copy writes, or verification; on revocation it keeps the original source for retry rather than deleting across Workspace boundaries. Cleanup-only retries for already imported reports additionally revalidate scan authority after reading bytes, calculating the saved digest, and persisting deletion intent. A lost authorization leaves the durable cleanup marker pending; it is not proof that the report was reimported or deleted. These safeguards do not promise distributed filesystem atomicity or cancellation of a write that already started.

After automatic importer completion or failure, Report Inbox intake rechecks the original scan authority before publishing a ledger entry, an error-derived learning-file entry or a completion status. Delayed cleanup digests and Files To Learn move/digest results require a fresh authority check before the caller can update its intake ledger; already-started durable filesystem operations are not claimed reversible. The importer itself still owns its durable write and recovery guarantees; suppressing a stale caller acknowledgment is not a claim that its already-started filesystem write can be rolled back. The scan revalidates authority around the final ledger write and file-enumeration status update.

Recognized Open RO DOCX reports require manual Import Report review; an asynchronous history write must finish and the originating scan must still hold Workspace/import authority before the intake ledger can claim manual-review readiness. A delayed error-derived digest on an already committed Open RO must also recheck scan authority before reporting the source retained for retry. These are caller-result safeguards, not cancellation of already-started storage writes.

Committed Open RO duplicate recovery is a separate post-import path: its source digest, durable roster read-back, workbook revalidation, dependent report/Assign Next repairs, final roster read-back and cleanup intent each await filesystem work. The scanner must revalidate its originating Workspace/write/import authority after each awaited boundary before replacing in-memory state, starting the next dependent action, deleting a source or recording clean completion. A stale caller returns without falsely completing the new Workspace's recovery; already-started filesystem writes or removal are not claimed cancelable or globally atomic.

Complete Open RO replacement remains a reviewed, byte-verified source operation: duplicate incoming repair-order IDs and missing IDs fail closed, digest replays and mid-review byte changes are rejected, and the owner must explicitly approve a partial replacement when not using the trusted automatic Inbox path. Its prior-roster absence count now reuses the already validated incoming-ID Set instead of performing a linear lookup per existing RO. This changes neither which ROs are considered missing nor the verification, approval, durable-write or rollback contracts. A synthetic membership benchmark is not a real connected-file or browser-end-to-end timing.

## Clean-install distribution contract

`scripts/build_distribution.py` reads the same `HANDOFF_RUNTIME_PATHS` catalog used by application handoff/runtime integrity checks. The builder:

1. requires the application source version to equal the Stable manifest version;
2. rejects protected or traversal runtime paths;
3. includes only cataloged application/runtime files;
4. obtains the four pinned third-party browser runtime files from the release workflow;
5. creates only an empty Workspace folder structure;
6. rejects initialized operational-state files from the package;
7. writes a deterministic ZIP, a SHA-256 checksum, and a per-file manifest; and
8. verifies all required runtime paths before publication.

The third-party browser libraries are pinned at release-build time:

- JSZip 3.10.1;
- PDF.js 5.6.205, converted from the upstream module distribution into the classic browser bundles required by the local `file://` runtime; and
- SheetJS CE 0.20.3 from the authoritative SheetJS distribution.

The GitHub Pages site is a static storefront pointing to the current Stable release asset. It never receives local operational data.

## Update contract

`updates/manifest.json` publishes Stable and Beta channels.

Current channels:

- Stable: `0.10.17`
- Beta: see `updates/manifest.json` for the current version, verified package and SHA-256 (Beta moves independently of Stable).

The compatibility floor is recorded in `updates/manifest.json`. The channel candidate builder prevents that floor from moving backwards and requires a new Stable version for a compatibility change.

A Stable version is considered published only when the matching formal GitHub Release exists at tag `v<version>` and contains the exact clean-install ZIP, ZIP checksum, release manifest, and updater package. The Stable manifest points to the **same tagged updater package** through GitHub's CORS-compatible raw file endpoint because browser-based local `file://` apps cannot fetch GitHub Release assets directly. The tag's package bytes, manifest SHA-256, and release asset must match.

Beta update packages are generated from current reviewed source with a distinct Beta version identity. Each Beta version is also recorded in cumulative package history and published as a prerelease with its package and checksum. The active Beta feed points to the versioned package file in the Baseline `main` tree and validates its exact SHA-256; the prerelease is a second downloadable copy whose bytes the publisher verifies after upload. Old package records and payloads are retained and checked before a candidate can be generated.

`.github/workflows/clean-release.yml` has two paths. A manual dispatch on `main` builds, validates, and pushes a candidate branch, then opens a normal pull request when the Actions token is permitted to do so. If repository policy denies that operation, the run succeeds with a compare link for opening the same normal pull request manually. Neither path commits to `main` or merges around branch rules. A push to `main` that changes channel metadata verifies package history, creates a new immutable Stable release only if its tag is absent, publishes the Beta prerelease, reads the assets back, and deploys the Repair Center. Existing releases must match their exact asset inventory and bytes; a tag without its release or a conflicting release fails closed.

The installed **Tools → Change how Service Operations Dashboard works → System Updates** workflow:

1. checks the selected public channel,
2. downloads the package in memory,
3. verifies package identity and SHA-256,
4. performs a dry run against the approved application allowlist,
5. rejects protected workspace targets,
6. requires explicit confirmation,
7. creates and verifies rollback material under `System Files/Workspace/backups/system-updates/`,
8. writes approved application files,
9. verifies written bytes, and
10. rolls back or exposes explicit recovery when verification cannot complete.

When the package updates application `index.html`, the layout-aware updater also maintains the root compatibility document required by migrated installs.

## Public source vs local configuration

Generic first-party runtime source, distribution/build logic, updater logic, tests, release metadata, and reviewed third-party notices may be public.

Store identity, advisor/employee mappings, source-adapter values, targets, operational state, source reports, history, backups, browser authority credentials, and other dealership-specific information remain local.

## Validation

The channel publisher reruns the public-content and cumulative-history checks after a reviewed candidate reaches `main`. A new Stable release builds and verifies the clean-install ZIP from pinned vendor inputs; an existing Stable release is downloaded and independently checked without rebuilding or replacing it. The publisher also verifies the Beta package and checksum after upload and deploys the Pages storefront from the verified Stable asset.

See [Offline distribution](DISTRIBUTION.md) and [Operating Intelligence](OPERATING-INTELLIGENCE.md).
