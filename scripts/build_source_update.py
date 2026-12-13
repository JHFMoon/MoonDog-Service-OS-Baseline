#!/usr/bin/env python3
"""Build a fresh update from reviewed runtime source, never from older packages."""

from __future__ import annotations

import argparse
import base64
import json
import re
from pathlib import Path

from build_distribution import load_contract, sha256, source_bytes
from check_publication import blocked_content, blocked_path


def update_paths(catalog: list[str]) -> list[str]:
    # Vendor code is pinned and built into a fresh install, not transported in
    # routine updates. The original updater contract permits only app assets.
    return sorted(p for p in catalog if p == "index.html" or (
        p.startswith("assets/") and Path(p).suffix.lower() in (".css", ".js", ".html", ".json")
    ))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vendor-dir", type=Path)
    parser.add_argument("--beta-version", default="")
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()

    version, catalog = load_contract()
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:-beta\.\d+)?", version):
        raise SystemExit("Invalid runtime version")
    if args.beta_version:
        if not re.fullmatch(r"\d+\.\d+\.\d+-beta\.[1-9]\d*", args.beta_version):
            raise SystemExit("Invalid Beta version")
        target_version = args.beta_version
    else:
        target_version = version
    files = []
    for path in update_paths(catalog):
        if blocked_path(path):
            raise SystemExit(f"Blocked runtime path: {path}")
        data = source_bytes(path, args.vendor_dir)
        if path == "assets/app.js" and target_version != version:
            old = f'const VERSION = "{version}";'.encode()
            if data.count(old) != 1:
                raise SystemExit("Unexpected runtime version declaration")
            data = data.replace(old, f'const VERSION = "{target_version}";'.encode(), 1)
        if blocked_content(data):
            raise SystemExit(f"Blocked runtime content: {path}")
        files.append({"path": path, "action": "put", "sha256": sha256(data),
                      "contentBase64": base64.b64encode(data).decode("ascii")})

    package = {"formatVersion": 1, "version": target_version,
               "approvedFiles": [item["path"] for item in files], "files": files}
    data = (json.dumps(package, sort_keys=True, separators=(",", ":")) + "\n").encode()
    if len(data) > 64 * 1024 * 1024:
        raise SystemExit("Package exceeds the updater's size limit")
    args.output_dir.mkdir(parents=True, exist_ok=True)
    result = args.output_dir / f"moondog-{target_version}.json"
    result.write_bytes(data)
    result.with_suffix(".json.sha256").write_text(f"{sha256(data)}  {result.name}\n", encoding="ascii")
    print(json.dumps({"version": target_version, "files": len(files), "sha256": sha256(data)}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
