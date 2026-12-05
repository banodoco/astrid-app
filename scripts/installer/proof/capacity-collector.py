#!/usr/bin/env python3
"""09-B1 proof-only storage observation. NEVER run before the Lead target mapping.

This is a stage-only observation, not a capacity admission receipt. It cannot
claim that polling bounds allocations created and deleted between samples.
The consumer must reject missing margins and unobserved install/apply phases.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
import threading
import time

CANDIDATE = "d6f01cc53fdc8bdd334b5358d94795935813cfbd"
AGENT = "d6e0ef6334ec20598eb9a6d9c290989dde7bd727"
RUNTIME = "d4274c6be12eda6662d64c164490edc742fdda34"
REVISION = "sha256:e5dd57a4a23c36c64e3d7bacaaa24eba26f02823f20bd4f2c99c596d6795656a"
TARGETS = {
    "linux-x64": ("Linux", "x86_64"),
    "linux-arm64": ("Linux", "aarch64"),
    "macos-x64": ("Darwin", "x86_64"),
    "macos-arm64": ("Darwin", "arm64"),
    "windows-x64": ("Windows", "AMD64"),
}
CLASSES = ("program", "python", "uv_cache", "npm_cache", "browser_cache", "temp", "packs")


def git_sha(directory: Path) -> str:
    return subprocess.check_output(
        ["git", "-C", str(directory), "rev-parse", "HEAD"], text=True
    ).strip()


def usage(directory: Path, *, omit_python: bool = False) -> int:
    """Allocated regular-file bytes. Symlinks and foreign trees are not traversed."""
    if not directory.exists():
        return 0
    total = 0
    for root, dirs, names in os.walk(directory, followlinks=False):
        root_path = Path(root)
        dirs[:] = [
            name for name in dirs
            if not (root_path / name).is_symlink()
            and not (omit_python and name == "py"
                     and root_path.parent.name == "versions")
        ]
        for name in names:
            file = root_path / name
            try:
                info = file.lstat()
                if file.is_symlink() or not file.is_file():
                    continue
                total += getattr(info, "st_blocks", 0) * 512 or info.st_size
            except OSError:
                continue
    return total


def python_usage(program: Path) -> int:
    versions = program / "versions"
    return sum(usage(root / "py") for root in versions.iterdir()
               if root.is_dir() and not root.is_symlink()) if versions.is_dir() else 0


def snapshot(roots: dict[str, Path]) -> dict[str, int]:
    return {key: (python_usage(roots["program"]) if key == "python"
                  else usage(root, omit_python=key == "program"))
            for key, root in roots.items()}


def emit(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, indent=2, sort_keys=True) + "\n")
    temporary.replace(path)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", required=True, choices=TARGETS)
    parser.add_argument("--candidate", required=True, type=Path)
    parser.add_argument("--agent", required=True, type=Path)
    parser.add_argument("--runtime", required=True, type=Path)
    parser.add_argument("--proof-source", required=True, type=Path)
    parser.add_argument("--uv", required=True, type=Path)
    parser.add_argument("--artifact", required=True, type=Path)
    args = parser.parse_args()
    candidate = args.candidate.resolve(strict=True)
    agent = args.agent.resolve(strict=True)
    runtime = args.runtime.resolve(strict=True)
    proof = args.proof_source.resolve(strict=True)
    if git_sha(candidate) != CANDIDATE or git_sha(agent) != AGENT or git_sha(runtime) != RUNTIME:
        raise SystemExit("REFUSED: checkout SHA differs from frozen production tuple")
    if git_sha(proof) == CANDIDATE:
        raise SystemExit("REFUSED: collector must be on the separate proof branch")
    observed = (platform.system(), platform.machine())
    if observed[0].lower() != TARGETS[args.target][0].lower() or observed[1].lower() != TARGETS[args.target][1].lower():
        raise SystemExit(f"REFUSED: hosted architecture mismatch: {observed}")
    manifest_file = candidate / "public" / "install-manifest.json"
    manifest_bytes = manifest_file.read_bytes()
    manifest = json.loads(manifest_bytes)
    if manifest["agent"]["sha"] != AGENT or manifest["runtime"]["sha"] != RUNTIME:
        raise SystemExit("REFUSED: manifest sources differ from the production tuple")
    if "capacity" in manifest:
        raise SystemExit("REFUSED: measurement input must not already carry capacity")
    for tool in ("bun", "node", "ffmpeg"):
        if args.target not in manifest["tools"][tool]["assets"]:
            raise SystemExit(f"REFUSED: {args.target} lacks {tool} asset")

    # Verify the exact canonical B1 revision with the candidate's producer, not
    # a duplicate Python hashing implementation.
    check = subprocess.run(
        ["node", "--input-type=module", "-e",
         "import{readFileSync}from'node:fs';"
         "import{capacityRevision}from'./scripts/installer/pin.mjs';"
         "console.log(capacityRevision(JSON.parse(readFileSync('public/install-manifest.json'))))"],
        cwd=candidate, capture_output=True, text=True, check=False,
    )
    if check.returncode or check.stdout.strip() != REVISION:
        raise SystemExit("REFUSED: canonical manifest capacity revision mismatch")

    uv = args.uv.resolve(strict=True)
    uv_check = subprocess.run([str(uv), "--version"], capture_output=True, text=True)
    if uv_check.returncode or uv_check.stdout.split()[:2] != ["uv", manifest["tools"]["uv"]["version"]]:
        raise SystemExit("REFUSED: pinned uv is unavailable")
    runner_temp = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    work = Path(tempfile.mkdtemp(prefix="astrid-b1-observation-", dir=runner_temp))
    home = work / "home"
    for folder in (home, work / "cache", work / "temp", work / "program", work / "data"):
        folder.mkdir(parents=True, exist_ok=True)
    roots = {
        "program": work / "program",
        "python": work / "program",  # nested version/py is excluded from program above
        "uv_cache": work / "cache" / "uv",
        "npm_cache": work / "cache" / "npm",
        "browser_cache": work / "cache" / "browser",
        "temp": work / "temp",
        "packs": home / "Astrid" / "packs",
    }
    for key in ("uv_cache", "npm_cache", "browser_cache", "packs"):
        roots[key].mkdir(parents=True, exist_ok=True)
    env = dict(os.environ)
    env.update({
        "HOME": str(home), "USERPROFILE": str(home),
        "XDG_DATA_HOME": str(home / ".local/share"),
        "XDG_CONFIG_HOME": str(home / ".config"),
        "XDG_STATE_HOME": str(home / ".local/state"),
        "LOCALAPPDATA": str(home / "AppData/Local"),
        "APPDATA": str(home / "AppData/Roaming"),
        "TMP": str(work / "temp"), "TEMP": str(work / "temp"),
        "TMPDIR": str(work / "temp"), "UV_CACHE_DIR": str(roots["uv_cache"]),
        "npm_config_cache": str(roots["npm_cache"]),
        "PLAYWRIGHT_BROWSERS_PATH": str(roots["browser_cache"]),
        "ASTRID_NO_BROWSER": "1",
        "PYTHONPATH": os.pathsep.join((str(agent), str(runtime), str(runtime / "packages/python"))),
    })
    # Stage only: no service activation, no modification to an installed profile.
    stage_code = (
        "import json,sys; from pathlib import Path;"
        "from astrid.installer.backend import Backend;"
        "root,data,log,uv,manifest=map(Path,sys.argv[1:]);"
        "Backend(root,log,uv).stage(json.loads(manifest.read_bytes()),root,data)"
    )
    argv = [sys.executable, "-c", stage_code, str(roots["program"]),
            str(work / "data"), str(work / "stage.log"), str(uv), str(manifest_file)]
    samples: list[dict] = []
    end = threading.Event()
    sampler_error: list[str] = []

    def watch() -> None:
        try:
            while not end.is_set():
                samples.append({"monotonic_ns": time.monotonic_ns(), **snapshot(roots)})
                end.wait(0.10)
            samples.append({"monotonic_ns": time.monotonic_ns(), **snapshot(roots)})
        except Exception as exc:
            sampler_error.append(f"{type(exc).__name__}: {exc}")

    watcher = threading.Thread(target=watch, daemon=True)
    watcher.start()
    start = time.monotonic_ns()
    try:
        completed = subprocess.run(argv, env=env, cwd=agent, capture_output=True,
                                   text=True, timeout=6000, check=False)
        exit_code = completed.returncode
        failure_tail = (completed.stderr or completed.stdout)[-2000:] if exit_code else None
    except subprocess.TimeoutExpired:
        exit_code, failure_tail = 124, "stage exceeded bounded 6000-second timeout"
    finally:
        end.set()
        watcher.join(timeout=20)
    if watcher.is_alive() or sampler_error or not samples:
        raise SystemExit("REFUSED: observer did not obtain complete sampling observations")
    peaks = {key: max(row[key] for row in samples) for key in CLASSES}
    interval_ns = max((b["monotonic_ns"] - a["monotonic_ns"]
                       for a, b in zip(samples, samples[1:])), default=0)
    collection_sha256 = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    receipt = {
        "schema": "astrid.b1-stage-observation.v1", "status": "observation-only",
        "candidate_app_sha": CANDIDATE, "collector_checkout_sha": git_sha(proof),
        "collector_file_sha256": collection_sha256,
        "manifest_sha256": hashlib.sha256(manifest_bytes).hexdigest(),
        "capacity_revision": REVISION, "agent_sha": AGENT, "runtime_sha": RUNTIME,
        "target": args.target, "host": {"system": observed[0], "machine": observed[1],
                                       "runner_os": os.environ.get("RUNNER_OS"),
                                       "image_os": os.environ.get("ImageOS"),
                                       "image_version": os.environ.get("ImageVersion")},
        "destination_paths": {key: str(value) for key, value in roots.items()},
        "scope": "Backend.stage only; no pack apply, service activation, or update backup",
        "measurement": {
            "method": "allocated file tree polling, 100ms requested; program excludes nested versions/*/py",
            "sample_count": len(samples), "max_observed_gap_ns": interval_ns,
            "elapsed_ns": time.monotonic_ns() - start,
            "observed_peak_bytes": peaks,
            "margin_bytes": None,
            "margin_method": "UNPROVED: polling cannot bound unsampled transient peak; provide independently justified upper bound before publishing",
        },
        "stage_exit_code": exit_code, "failure_tail": failure_tail,
    }
    emit(args.artifact, receipt)
    # A sampled observation is NOT a complete B1 capacity receipt.
    if exit_code:
        return exit_code
    print("B1 raw stage observation emitted; margin and full install/apply still unproved")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
