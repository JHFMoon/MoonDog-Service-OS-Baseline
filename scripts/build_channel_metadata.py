#!/usr/bin/env python3
"""Generate unpublished Stable/Beta channel metadata for fresh baseline packages."""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import re
import subprocess
from pathlib import Path

from build_distribution import ROOT, load_contract
from build_source_update import update_paths
from check_publication import blocked_content, blocked_path

BASE = "https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/"
STABLE = re.compile(r"\d+\.\d+\.\d+")
BETA = re.compile(r"\d+\.\d+\.\d+-beta\.\d+")
SHA256 = re.compile(r"[0-9a-f]{64}")


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def tagged_stable_package(version: str) -> bytes:
    # Existing Stable is read from its immutable public release, not today's catalog.
    try:
        return subprocess.check_output(
            ["git", "show", f"refs/tags/v{version}:updates/packages/moondog-{version}.json"],
            cwd=ROOT, stderr=subprocess.DEVNULL,
        )
    except (OSError, subprocess.CalledProcessError) as error:
        raise ValueError("Cannot verify the exact tagged Stable package") from error


def inspect_package(path: Path, channel: str, minimum: str, retained: dict | None = None) -> dict:
    if path.stat().st_size > 64 * 1024 * 1024:
        raise ValueError("Package exceeds the updater's size limit")
    raw = path.read_bytes()
    package = json.loads(raw)
    version = package.get("version", "")
    rule = STABLE if channel == "stable" else BETA
    if (not rule.fullmatch(version) or path.name != f"moondog-{version}.json"
            or package.get("formatVersion") != 1):
        raise ValueError("Invalid package version, file name, or format")
    entries = package.get("files", [])
    if not entries or package.get("approvedFiles") != [entry.get("path") for entry in entries]:
        raise ValueError("Package does not match its declared runtime catalog")
    names = set()
    if retained is not None:
        if (channel != "stable" or retained.get("channel") != "stable"
                or version != retained.get("version") or minimum != retained.get("minimumCompatibleVersion")
                or digest(raw) != retained.get("sha256") or raw != tagged_stable_package(version)):
            raise ValueError("Retained Stable must match both package history and its immutable tag")
    else:
        _, runtime = load_contract()
        runtime = update_paths(runtime)
        if len(entries) != len(runtime) or set(package["approvedFiles"]) != set(runtime):
            raise ValueError("Package must contain exactly the reviewed runtime files")
    for entry in entries:
        f = entry["path"]
        if (not isinstance(f, str) or not re.fullmatch(r"[A-Za-z0-9_. /-]+", f)
                or any(p in ("", ".", "..", "Workspace") for p in f.split("/"))
                or blocked_path(f) or f.casefold() in names or entry.get("action") != "put"):
            raise ValueError("Unexpected runtime path or action")
        names.add(f.casefold())
        data = base64.b64decode(entry["contentBase64"], validate=True)
        if digest(data) != entry.get("sha256"):
            raise ValueError("Runtime hash mismatch")
        if blocked_content(data):
            raise ValueError("Package contains blocked content")
    app = next((entry for entry in entries if entry["path"] == "assets/app.js"), None)
    if app is None or f'const VERSION = "{version}";'.encode() not in base64.b64decode(app["contentBase64"], validate=True):
        raise ValueError("Package version does not match the included application")
    ref = f"v{version}" if channel == "stable" else "main"
    return dict(version=version, packageUrl=BASE + ref + "/updates/packages/" + path.name, sha256=digest(raw),
                minimumCompatibleVersion=minimum, migrationRequired=False, releaseNotes="")


def read_history(path: Path) -> dict[str, dict]:
    if not path.exists():
        return {}
    value = json.loads(path.read_bytes())
    if (value.get("format") != "moondog-package-history" or value.get("formatVersion") != 1 or
            not isinstance(value.get("versions"), dict)):
        raise ValueError("Existing package history has an unknown format")
    versions = value["versions"]
    for version, entry in versions.items():
        if (not isinstance(entry, dict) or entry.get("version") != version or
                set(entry) != {"version", "packageUrl", "sha256", "minimumCompatibleVersion",
                               "migrationRequired", "releaseNotes", "channel"}):
            raise ValueError("Existing package history has an invalid version entry")
        channel = entry.get("channel")
        pattern = STABLE if channel == "stable" else BETA if channel == "beta" else None
        expected_ref = f"v{version}" if channel == "stable" else "main"
        if (pattern is None or not pattern.fullmatch(version) or not SHA256.fullmatch(entry.get("sha256", "")) or
                not STABLE.fullmatch(entry.get("minimumCompatibleVersion", "")) or
                entry.get("migrationRequired") is not False or
                entry.get("packageUrl") != BASE + expected_ref + f"/updates/packages/moondog-{version}.json" or
                not isinstance(entry.get("releaseNotes"), str)):
            raise ValueError("Existing package history contains an invalid or untrusted entry")
        package = path.parent / "packages" / f"moondog-{version}.json"
        if not package.is_file() or digest(package.read_bytes()) != entry["sha256"]:
            raise ValueError("Existing package history is missing its exact retained package")
    return versions


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stable", type=Path, required=True)
    parser.add_argument("--beta", type=Path, required=True)
    parser.add_argument("--minimum-compatible-version", required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--history-file", type=Path, default=Path(__file__).resolve().parents[1] / "updates" / "package-history.json")
    args = parser.parse_args()
    minimum = args.minimum_compatible_version
    if not STABLE.fullmatch(minimum):
        parser.error("Minimum compatible version must be a Stable version")
    try:
        history = read_history(args.history_file)
        retained_stable = history.get(args.stable.stem.removeprefix("moondog-"))
        releases = {
            "stable": inspect_package(args.stable, "stable", minimum, retained=retained_stable),
            "beta": inspect_package(args.beta, "beta", minimum),
        }
        for channel, entry in releases.items():
            version = entry["version"]
            record = {**entry, "channel": channel}
            previous = history.get(version)
            if previous is not None and previous != record:
                raise ValueError("A published package version is immutable and cannot be reused")
            history[version] = record
    except (OSError, UnicodeError, json.JSONDecodeError, ValueError, AttributeError, KeyError, TypeError) as err:
        parser.error(str(err))
    args.output_dir.mkdir(parents=True, exist_ok=True)
    for name, data in (("manifest.json", releases), ("package-history.json", {
        "format": "moondog-package-history", "formatVersion": 1, "versions": history,
    })):
        (args.output_dir / name).write_text(json.dumps(data, indent=2, sort_keys=True) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
