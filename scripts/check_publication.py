"""Fail publication when tracked files cross the public data boundary."""

from pathlib import Path
import base64
import binascii
import hashlib
import json
import os
import re
import subprocess


BLOCKED_DIRS = {
    "data", "history", "backup", "backups", "reports", "exports",
    "logs", "temp", "tmp", "customers", "employees", "contacts",
    "repair-orders", "ro-data", "store-data", "operational-data",
}
BLOCKED_EXTENSIONS = {
    ".xlsx", ".xls", ".csv", ".pdf", ".doc", ".docx", ".ppt", ".pptx",
    ".png", ".jpg", ".jpeg", ".webp", ".heic", ".zip", ".7z", ".rar",
    ".log", ".tmp", ".bak",
}
BLOCKED_LOCAL_STATE = {
    "current-state.json", "settings.json", "appointments.json",
    "advisor-performance.json", "operational-metrics.json",
    "assign-next.json", "auto-import.json", "meeting-cycle.json",
    "recovery.json",
}
PRIVATE_KEY_PATTERN = re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----")
TOKEN_PATTERN = re.compile(rb"\b(?:gh[opusr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{20,})\b")
LOCAL_TARGET_LITERAL_PATTERN = re.compile(
    rb"\b(?:grossMinimum|grossStretch|storeGrossTarget|dealerNps|vir|menuPresentation|menuPenetration|mediaViewed|texting|cpElr|cpHoursPerRo)\s*:\s*-?(?:\d|\.\d)"
)
LOCAL_TARGET_TEXT_PATTERN = re.compile(
    rb"(?i)(?:(?:\bgoal\b|\btarget\b|\bminimum\b|\bstretch\b)[^\r\n]{0,28}(?:\$\s*\d|\b\d+(?:\.\d+)?%)|(?:\$\s*\d|\b\d+(?:\.\d+)?%)[^\r\n]{0,28}(?:\bgoal\b|\btarget\b|\bminimum\b|\bstretch\b))"
)


def blocked_path(path):
    parts = path.replace("\\", "/").lower().split("/")
    directories, name = parts[:-1], parts[-1]
    if any(
        part in BLOCKED_DIRS or "drop reports here" in part or "files to learn" in part
        for part in directories
    ):
        return True
    return (
        Path(name).suffix in BLOCKED_EXTENSIONS
        or name in BLOCKED_LOCAL_STATE
        or (name.endswith(".json") and (name.endswith("-state.json") or name.startswith("local-")))
        or name == ".env" or name.startswith(".env.")
        or name.endswith((".key", ".pem"))
        or name.startswith(("credentials", "secrets"))
    )


def blocked_content(content):
    return (
        PRIVATE_KEY_PATTERN.search(content) is not None
        or TOKEN_PATTERN.search(content) is not None
        or LOCAL_TARGET_LITERAL_PATTERN.search(content) is not None
        or LOCAL_TARGET_TEXT_PATTERN.search(content) is not None
    )


def release_contract_errors(root):
    """Fail closed when a published Beta cannot return to the current Stable."""
    manifest_path = root / "updates" / "manifest.json"
    if not manifest_path.exists():
        return []
    try:
        manifest = json.loads(manifest_path.read_bytes())
        stable, beta = manifest["stable"], manifest["beta"]
        if beta["migrationRequired"] is not False:
            raise ValueError("Beta migrations must be reversible and are not published")
        packages = {}
        for channel, release in (("stable", stable), ("beta", beta)):
            version = release["version"]
            pattern = r"\d+\.\d+\.\d+" + (r"-beta\.\d+" if channel == "beta" else "")
            if not isinstance(version, str) or not re.fullmatch(pattern, version):
                raise ValueError(f"{channel} version is invalid")
            filename = f"moondog-{version}.json"
            relative = f"updates/packages/{filename}"
            if channel == "stable":
                # A formal GitHub Release is still required. Its tagged raw mirror
                # is the only supported browser-friendly way to fetch its bytes
                # from a local file:// application (Release assets do not serve CORS).
                expected_url = (
                    f"https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/"
                    f"v{version}/{relative}"
                )
            else:
                expected_url = f"https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/main/{relative}"
            if release["packageUrl"] != expected_url:
                raise ValueError(f"{channel} package URL is missing or untrusted")
            raw = (root / relative).read_bytes()
            if hashlib.sha256(raw).hexdigest() != release["sha256"]:
                raise ValueError(f"{channel} package SHA-256 mismatch")
            package = json.loads(raw)
            if package["formatVersion"] != 1 or package["version"] != version:
                raise ValueError(f"{channel} package version mismatch")
            files = package["files"]
            paths = [entry["path"] for entry in files]
            if not paths or paths != package["approvedFiles"] or len(paths) != len(set(paths)):
                raise ValueError(f"{channel} approved file list mismatch")
            for entry in files:
                path = entry["path"]
                if (path.startswith("/") or "\\" in path or
                    any(part in ("", ".", "..") for part in path.split("/")) or
                    blocked_path(path) or not (
                        path == "index.html" or (
                            path.startswith("assets/") and
                            Path(path).suffix.lower() in (".css", ".js", ".html", ".json")
                        )
                    )):
                    raise ValueError(f"{channel} contains protected or unknown path")
                if entry["action"] != "put":
                    raise ValueError(f"{channel} contains an unsupported deletion")
                content = base64.b64decode(entry["contentBase64"], validate=True)
                if hashlib.sha256(content).hexdigest() != entry["sha256"] or blocked_content(content):
                    raise ValueError(f"{channel} file hash or public boundary failed")
            packages[channel] = {entry["path"]: entry for entry in files}
        history = json.loads((root / "updates" / "package-history.json").read_bytes())
        if (history.get("format") != "moondog-package-history" or history.get("formatVersion") != 1 or
                not isinstance(history.get("versions"), dict) or not history["versions"]):
            raise ValueError("Package history has an unknown or empty format")
        history_versions = history["versions"]
        package_paths = {path.stem.removeprefix("moondog-") for path in
                         (root / "updates" / "packages").glob("moondog-*.json")}
        if package_paths != set(history_versions):
            raise ValueError("Versioned package files and rollback history do not match")
        stable_paths = set(packages["stable"])
        for channel, release in (("stable", stable), ("beta", beta)):
            current = history_versions.get(release["version"])
            if current != {**release, "channel": channel}:
                raise ValueError(f"Current {channel} channel is missing from package history")
        for version, entry in history_versions.items():
            if not isinstance(entry, dict) or entry.get("version") != version:
                raise ValueError("Package history contains an invalid version entry")
            channel = entry.get("channel")
            pattern = r"\d+\.\d+\.\d+" if channel == "stable" else r"\d+\.\d+\.\d+-beta\.\d+" if channel == "beta" else None
            expected_ref = f"v{version}" if channel == "stable" else "main"
            relative = f"updates/packages/moondog-{version}.json"
            expected_url = (
                f"https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/"
                f"{expected_ref}/{relative}"
            )
            if (pattern is None or not re.fullmatch(pattern, version) or
                    set(entry) != {"version", "packageUrl", "sha256", "minimumCompatibleVersion",
                                   "migrationRequired", "releaseNotes", "channel"} or
                    entry.get("packageUrl") != expected_url or
                    not re.fullmatch(r"[0-9a-f]{64}", entry.get("sha256", "")) or
                    not re.fullmatch(r"\d+\.\d+\.\d+", entry.get("minimumCompatibleVersion", "")) or
                    entry.get("migrationRequired") is not False or
                    not isinstance(entry.get("releaseNotes"), str)):
                raise ValueError("Package history contains invalid or untrusted metadata")
            raw = (root / relative).read_bytes()
            if hashlib.sha256(raw).hexdigest() != entry["sha256"]:
                raise ValueError(f"Historical package SHA-256 mismatch: {version}")
            previous = json.loads(raw)
            files = previous.get("files")
            paths = [item.get("path") for item in files] if isinstance(files, list) else []
            if (previous.get("formatVersion") != 1 or previous.get("version") != version or
                    not paths or paths != previous.get("approvedFiles") or len(paths) != len(set(paths))):
                raise ValueError(f"Historical package inventory mismatch: {version}")
            for item in files:
                path = item.get("path")
                if (not isinstance(path, str) or item.get("action") != "put" or blocked_path(path) or
                        not (path == "index.html" or (path.startswith("assets/") and
                             Path(path).suffix.lower() in (".css", ".js", ".html", ".json")))):
                    raise ValueError(f"Historical package contains an unapproved path: {version}")
                content = base64.b64decode(item.get("contentBase64", ""), validate=True)
                if hashlib.sha256(content).hexdigest() != item.get("sha256") or blocked_content(content):
                    raise ValueError(f"Historical package content failed integrity or privacy checks: {version}")
            if channel == "beta" and not set(paths).issubset(stable_paths):
                raise ValueError("Current Stable package does not restore every retained Beta package")
        return []
    except (KeyError, TypeError, ValueError, OSError, UnicodeError, binascii.Error) as error:
        return [str(error)]


def scan(root):
    paths = subprocess.check_output(["git", "ls-files", "-z"], cwd=root).split(b"\0")
    violations = []
    for raw_path in filter(None, paths):
        path = os.fsdecode(raw_path)
        if blocked_path(path):
            violations.append(f"blocked path: {path}")
            continue
        content = subprocess.check_output(["git", "show", ":" + path], cwd=root)
        if blocked_content(content):
            violations.append(f"blocked content: {path}")
    violations.extend(f"release contract: {message}" for message in release_contract_errors(root))
    for violation in violations:
        print(violation)
    return len(violations)


if __name__ == "__main__":
    count = scan(Path(__file__).resolve().parents[1])
    if count:
        raise SystemExit(f"Publication check failed: {count} tracked file(s) cross the public data boundary.")
    print("Publication check passed.")
