# MoonDog Service Operations Dashboard

This is the clean distribution source for the browser-based Service Operations Dashboard. It does not include dealership data, a populated Workspace, or historical releases. New installs start with an empty Workspace.

The browser runtime starts at `index.html`. See `distribution/dependencies.json` and the pinned vendor preparation script for the third-party assets used by the runtime. The accompanying upstream notices are under `vendor/`. Keep any operational data and store configuration out of this repository.

The dashboard checks only the update feed belonging to this repository. The manual Clean release delivery workflow builds fresh artifacts and publishes the Repair Center.

## Build a clean offline install locally

From this checkout, using Bash, Python 3, Node.js/npm, curl, and unzip:

```sh
bash scripts/prepare_distribution_vendor.sh .build/vendor
python3 scripts/build_distribution.py --check-source
python3 scripts/build_distribution.py --vendor-dir .build/vendor
```

The builder writes the local install archive and its checksum under `dist/`. It includes an unconfigured Workspace and the existing Edge launcher. This does not publish a release or enable automatic updates.


The Repair Center and browser setup source are under `distribution/site/`. Online repair and delivery use new release assets from this repository; old packages are not reused.

To build a new updater package entirely from reviewed runtime source and pinned vendor inputs:

```sh
python3 scripts/build_source_update.py --vendor-dir .build/vendor --output-dir dist/update
```

This writes a local package and checksum only. It does not import old packages or publish a channel.

When fresh Stable and Beta packages have both been built from reviewed source, generate the channel manifest and package history locally:

```sh
python3 scripts/build_channel_metadata.py \
  --stable path/to/moondog-X.Y.Z.json \
  --beta path/to/moondog-X.Y.Z-beta.N.json \
  --minimum-compatible-version 0.10.9 \
  --output-dir dist/channels
```

The metadata points only to this repository. It is not a deployed feed: publish fresh artifacts and their metadata deliberately before enabling the updater. Do not import historical packages or a populated Workspace.
