# MoonDog Service Operations Dashboard

This repository contains the browser-based Service Operations Dashboard, its tests, documentation, and release tooling. The runtime starts at `index.html`; `00 - OPEN DASHBOARD.html` is the local launcher. New installs start with an empty Workspace. Workspace data and store configuration stay on the user's computer.

## Current channels

This repository is the authority for its own update feed. Stable and Beta channel versions and package identities are recorded in `updates/manifest.json` and the corresponding release assets. The Repair Center is published at [repair-moondog.html](https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/repair-moondog.html). Stable and Beta publications are separate; a Beta candidate does not change Stable.

## Clean offline install

Build locally with Bash, Python 3, Node.js/npm, curl, and unzip:

```sh
bash scripts/prepare_distribution_vendor.sh .build/vendor
python3 scripts/build_distribution.py --check-source
python3 scripts/build_distribution.py --vendor-dir .build/vendor
```

The builder writes the install archive and checksum under `dist/`; it does not publish a release. The package contains application files and an empty Workspace.

## Update and recovery safety

The updater verifies the selected channel's package authority, version, digest, and app-only path allowlist before changing application files. Repair and rollback preserve the Workspace. See [the architecture](docs/ARCHITECTURE.md), [distribution contract](docs/DISTRIBUTION.md), and [release process](docs/RELEASE-PROCESS.md).

## Privacy boundary

This source tree contains no populated Workspace or operational report data. Use synthetic data in development and keep all store-specific content local.
