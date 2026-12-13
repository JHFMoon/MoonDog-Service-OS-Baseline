# MoonDog Service Operations Dashboard

This is a source-only baseline for the browser-based Service Operations Dashboard. It does not include dealership data, a populated Workspace, release packages, GitHub Pages, or a new update feed. The source is not an installed or supported release.

The browser runtime starts at `index.html`. See `distribution/dependencies.json` and the pinned vendor preparation script for the third-party assets used by the runtime. The accompanying upstream notices are under `vendor/`. Keep any operational data and store configuration out of this repository.

The dashboard’s default update checks are disabled for this source-only baseline.

## Build a clean offline install locally

From this checkout, using Bash, Python 3, Node.js/npm, curl, and unzip:

```sh
bash scripts/prepare_distribution_vendor.sh .build/vendor
python3 scripts/build_distribution.py --check-source
python3 scripts/build_distribution.py --vendor-dir .build/vendor
```

The builder writes the local install archive and its checksum under `dist/`. It includes an unconfigured Workspace and the existing Edge launcher. This does not publish a release or enable automatic updates.


The Repair Center and browser setup source are under `distribution/site/`. They are not deployed. Online repair and delivery require new release assets from this repository; old packages are not reused.

To build a new updater package entirely from reviewed runtime source and pinned vendor inputs:

```sh
python3 scripts/build_source_update.py --vendor-dir .build/vendor --output-dir dist/update
```

This writes a local package and checksum only. It does not import old packages or publish a channel.
