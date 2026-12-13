#!/usr/bin/env python3
"""Prepare a sanitized Stable/Beta channel update for an ordinary pull request."""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STABLE = re.compile(r"(\d+)\.(\d+)\.(\d+)")
BETA = re.compile(r"(\d+)\.(\d+)\.(\d+)-beta\.([1-9]\d*)")


def stable_tuple(value: str) -> tuple[int, int, int]:
    match = STABLE.fullmatch(value)
    if not match:
        raise ValueError("Stable version must use X.Y.Z")
    return tuple(map(int, match.groups()))


def beta_tuple(value: str) -> tuple[int, int, int, int]:
    match = BETA.fullmatch(value)
    if not match:
        raise ValueError("Beta version must use X.Y.Z-beta.N")
    return tuple(map(int, match.groups()))


def run(*args: str) -> None:
    subprocess.run([sys.executable, *args], cwd=ROOT, check=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stable-version", required=True)
    parser.add_argument("--beta-version", required=True)
    parser.add_argument("--minimum-compatible-version", default="")
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()

    try:
        stable = stable_tuple(args.stable_version)
        beta = beta_tuple(args.beta_version)
        current = json.loads((ROOT / "updates/manifest.json").read_bytes())
        current_stable = current["stable"]
        current_beta = current["beta"]
        current_stable_tuple = stable_tuple(current_stable["version"])
        current_beta_tuple = beta_tuple(current_beta["version"])
        minimum_text = args.minimum_compatible_version or current_stable["minimumCompatibleVersion"]
        minimum = stable_tuple(minimum_text)
        app_version = re.search(r'const VERSION = "([^\"]+)";', (ROOT / "assets/app.js").read_text())
        if not app_version or app_version.group(1) != args.stable_version:
            raise ValueError("Stable candidate must match the reviewed application version")
        if stable < current_stable_tuple:
            raise ValueError("Stable candidate cannot move backwards")
        if beta <= current_beta_tuple:
            raise ValueError("Beta candidate must advance beyond the published Beta version")
        if beta[:3] < stable:
            raise ValueError("Beta candidate must target the new Stable version or a later version")
        if minimum < stable_tuple(current_stable["minimumCompatibleVersion"]):
            raise ValueError("Minimum compatible version cannot move backwards")
        if stable == current_stable_tuple and minimum != stable_tuple(current_stable["minimumCompatibleVersion"]):
            raise ValueError("A Stable compatibility change requires a new Stable version")
        if minimum > stable:
            raise ValueError("Minimum compatible version cannot exceed the new Stable version")
    except (OSError, UnicodeError, json.JSONDecodeError, KeyError, TypeError, ValueError) as error:
        parser.error(str(error))

    output_dir = args.output_dir.resolve()
    if output_dir == ROOT or ROOT in output_dir.parents:
        parser.error("Generated artifacts must be staged outside the repository")
    if output_dir.exists() and any(output_dir.iterdir()):
        parser.error("Output directory must be empty")
    output_dir.mkdir(parents=True, exist_ok=True)
    package_stage = output_dir / "packages"
    package_stage.mkdir()
    stable_package = ROOT / "updates" / "packages" / f"moondog-{args.stable_version}.json"
    new_stable = stable > current_stable_tuple
    if new_stable:
        run("scripts/build_source_update.py", "--output-dir", str(package_stage))
        stable_package = package_stage / f"moondog-{args.stable_version}.json"
    elif not stable_package.is_file():
        parser.error("Current Stable package is missing; refusing to synthesize a replacement")
    run("scripts/build_source_update.py", "--beta-version", args.beta_version,
        "--output-dir", str(package_stage))
    metadata_stage = output_dir / "metadata"
    run("scripts/build_channel_metadata.py",
        "--stable", str(stable_package),
        "--beta", str(package_stage / f"moondog-{args.beta_version}.json"),
        "--minimum-compatible-version", minimum_text,
        "--output-dir", str(metadata_stage))

    updates = ROOT / "updates"
    package_dir = updates / "packages"
    generated = {
        package_dir / f"moondog-{args.beta_version}.json": package_stage / f"moondog-{args.beta_version}.json",
        updates / "manifest.json": metadata_stage / "manifest.json",
        updates / "package-history.json": metadata_stage / "package-history.json",
    }
    if new_stable:
        generated[package_dir / f"moondog-{args.stable_version}.json"] = package_stage / f"moondog-{args.stable_version}.json"
    collisions = [str(path.relative_to(ROOT)) for path in generated if path.exists() and path.name.startswith("moondog-")]
    if collisions:
        parser.error("Refusing to replace an existing versioned package: " + ", ".join(collisions))
    for destination, source in generated.items():
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_name(destination.name + ".candidate-tmp")
        shutil.copyfile(source, temporary)
        temporary.replace(destination)

    run("scripts/check_publication.py")
    print(json.dumps({"status": "candidate-ready", "stable": args.stable_version,
                      "beta": args.beta_version, "minimumCompatibleVersion": minimum_text,
                      "newPackages": len([path for path in generated if path.parent == package_dir])}, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
