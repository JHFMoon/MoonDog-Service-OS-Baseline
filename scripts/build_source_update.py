#!/usr/bin/env python3
"""Build a fresh update from reviewed runtime source, never from older packages."""

from __future__ import annotations

import argparse
import base64
import json
import re
from pathlib import Path

from build_distribution import VENDOR_BINARIES, load_contract, sha256, source_bytes, validate_vendor
from check_publication import blocked_content, blocked_path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vendor-dir", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()

    version, catalog = load_contract()
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:-beta\.\d+)?", version):
        raise SystemExit("Invalid runtime version")
    files = []
    for path in sorted(catalog):
        if blocked_path(path):
            raise SystemExit(f"Blocked runtime path: {path}")
        data = source_bytes(path, args.vendor_dir)
        if path in VENDOR_BINARIES:
            validate_vendor(path, data)
        elif blocked_content(data):
            raise SystemExit(f"Blocked runtime content: {path}")
        files.append({"path": path, "action": "put", "sha256": sha256(data),
                      "contentBase64": base64.b64encode(data).decode("ascii")})

    package = {"formatVersion": 1, "version": version,
               "approvedFiles": [item["path"] for item in files], "files": files}
    data = (json.dumps(package, sort_keys=True, separators=(",", ":")) + "\n").encode()
    if len(data) > 64 * 1024 * 1024:
        raise SystemExit("Package exceeds the updater's size limit")
    args.output_dir.mkdir(parents=True, exist_ok=True)
    result = args.output_dir / f"moondog-{version}.json"
    result.write_bytes(data)
    result.with_suffix(".json.sha256").write_text(f"{sha256(data)}  {result.name}\n", encoding="ascii")
    print(json.dumps({"version": version, "files": len(files), "sha256": sha256(data)}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
