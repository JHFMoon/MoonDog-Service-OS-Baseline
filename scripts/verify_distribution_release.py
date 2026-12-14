#!/usr/bin/env python3
"""Verify the integrity and Workspace boundary of a downloaded Stable ZIP."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import zipfile
from pathlib import PurePosixPath


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def fail(message: str) -> None:
    raise SystemExit(message)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zip", required=True)
    parser.add_argument("--checksum", required=True)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--expected-version", required=True)
    args = parser.parse_args()

    try:
        from pathlib import Path
        zip_path = Path(args.zip)
        manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
        checksum = Path(args.checksum).read_text(encoding="ascii")
        archive_bytes = zip_path.read_bytes()
        archive_sha = sha256(archive_bytes)
        if not isinstance(manifest, dict):
            fail("Stable ZIP release manifest is invalid")
        if (manifest.get("format") != "service-operations-dashboard-release-asset" or
                manifest.get("formatVersion") != 1 or manifest.get("version") != args.expected_version or
                manifest.get("asset") != zip_path.name or
                manifest.get("workspaceProtectedFromUpdates") is not True or
                manifest.get("sha256") != archive_sha or
                checksum != f"{archive_sha}  {manifest['asset']}\n"):
            fail("Stable ZIP release metadata or checksum does not match")

        runtime = manifest.get("runtime")
        if not isinstance(runtime, list) or not all(isinstance(item, dict) for item in runtime):
            fail("Stable ZIP runtime inventory is inconsistent")
        legacy_workspace_readme = [item for item in runtime
                                   if item.get("path") == "System Files/Workspace/README.txt"]
        runtime_items = [item for item in runtime if item not in legacy_workspace_readme]
        if (manifest.get("runtimeFileCount") != len(runtime_items) or len(legacy_workspace_readme) > 1 or
                len(runtime) != len(runtime_items) + len(legacy_workspace_readme)):
            fail("Stable ZIP runtime inventory is inconsistent")
        runtime_paths = [item.get("path") for item in runtime_items]
        if not all(isinstance(path, str) for path in runtime_paths) or len(runtime_paths) != len(set(runtime_paths)):
            fail("Stable ZIP runtime inventory contains duplicate paths")
        for path in runtime_paths:
            if not isinstance(path, str) or not path.startswith("System Files/") or "/Workspace/" in path:
                fail("Stable ZIP runtime inventory crosses the protected Workspace boundary")

        prefix = "Service Operations Dashboard/"
        with zipfile.ZipFile(args.zip) as archive:
            names = archive.namelist()
            if (len(names) != len(set(names)) or
                    any(name.startswith("/") or "\\" in name or ".." in PurePosixPath(name).parts for name in names) or
                    any(name != prefix.rstrip("/") and not name.startswith(prefix) for name in names)):
                fail("Stable ZIP has duplicate, absolute, or traversal paths")
            install_manifest_path = prefix + "INSTALLATION-MANIFEST.json"
            if install_manifest_path not in names:
                fail("Stable ZIP has no installation manifest")
            installed = json.loads(archive.read(install_manifest_path))
            if not isinstance(installed, dict) or (installed.get("format") != "service-operations-dashboard-clean-install" or
                    installed.get("formatVersion") != 1 or installed.get("version") != args.expected_version or
                    installed.get("workspaceRoot") != "System Files/Workspace" or
                    installed.get("workspaceProtectedFromUpdates") is not True):
                fail("Stable ZIP installation contract is invalid")
            files = installed.get("files")
            if not isinstance(files, list) or not files:
                fail("Stable ZIP has no file inventory")
            listed = {}
            total_size = 0
            for item in files:
                if not isinstance(item, dict):
                    fail("Stable ZIP installation inventory is invalid")
                path = item.get("path")
                if (not isinstance(path, str) or path in listed or path.startswith("/") or
                        "\\" in path or ".." in PurePosixPath(path).parts or
                        not re.fullmatch(r"[0-9a-f]{64}", item.get("sha256", "")) or
                        not isinstance(item.get("size"), int) or item["size"] < 0 or item["size"] > 64 * 1024 * 1024):
                    fail("Stable ZIP installation inventory is invalid")
                listed[path] = item
                archive_path = prefix + path
                if archive_path not in names:
                    fail("Stable ZIP is missing an inventoried file")
                info = archive.getinfo(archive_path)
                total_size += info.file_size
                if info.file_size != item["size"] or total_size > 256 * 1024 * 1024:
                    fail("Stable ZIP exceeds the bounded installation inventory")
                content = archive.read(archive_path)
                if len(content) != item["size"] or sha256(content) != item["sha256"]:
                    fail("Stable ZIP file bytes do not match its installation inventory")
            file_names = {name[len(prefix):] for name in names
                          if name.startswith(prefix) and not name.endswith("/") and name != install_manifest_path}
            if file_names != set(listed):
                fail("Stable ZIP contains a file outside its installation inventory")
            for entry in runtime_items + legacy_workspace_readme:
                content = archive.read(prefix + entry["path"])
                if len(content) != entry.get("size") or sha256(content) != entry.get("sha256"):
                    fail("Stable ZIP runtime file hash does not match release metadata")
            workspace_files = {path for path in listed if path.startswith("System Files/Workspace/")}
            if workspace_files != {"System Files/Workspace/README.txt"}:
                fail("Stable ZIP includes Workspace state instead of an empty local boundary")
            expected_runtime = {path for path in listed if path.startswith("System Files/") and
                                "/Workspace/" not in path}
            if set(runtime_paths) != expected_runtime:
                fail("Stable ZIP runtime list does not cover exactly the app files")

    except (OSError, UnicodeError, json.JSONDecodeError, KeyError, TypeError, AttributeError,
            zipfile.BadZipFile) as error:
        fail(f"Stable ZIP could not be verified: {error}")
    print(json.dumps({"status": "verified", "version": args.expected_version,
                      "runtimeFiles": len(runtime_paths), "archiveSha256": archive_sha,
                      "workspaceFiles": 1,
                      "legacyWorkspaceReadmeListedAsRuntime": bool(legacy_workspace_readme)}, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
