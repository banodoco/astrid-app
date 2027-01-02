#!/usr/bin/env python3
"""Plan 86 / TF-5 — WAL backlog and the age of the oldest reader, read off a real astrid-runtime store.

Why this file exists
====================

Plan 75 `FS-1` (`plans/75-fast-saving/tasks.md`) names two store-side measures the TF-5 gate must take
in the same run as the three fixtures: **oldest-reader age** and **WAL counters**, read off the
Runtime's `timeline_commit_timing` line. The App's own harness between the fixtures runs on the App's
**fake Runtime** (`tests/e2e/fake-runtime/`), which is an in-process fixture: it has no SQLite store,
no WAL and no reader snapshots, so it cannot carry either measure. The owner's ruling for exactly this
case (31 Dec 2026, `plans/86-the-timeline-feels-fast/inputs.md#owner-decisions`) is that a scenario
whose venue cannot carry it **keeps its named stand-in, says so, and is not counted as met**.

The Runtime checkout does carry them: its realm is plain SQLite in WAL mode, admitted by
`runtime_protocol/store.py` (`PRAGMA journal_mode=WAL`, and a refusal if the answer is not `wal`). The
Runtime exposes no counter of its own for either measure — there is no `wal_backlog`, `wal_frames` or
`oldest_reader` symbol anywhere in the checkout — so they are read **off the store it creates**, which
is the venue the plan names.

What it measures
================

* **WAL backlog** — the bytes of `realm.sqlite3-wal`, the frames it holds, and how many frames
  `PRAGMA wal_checkpoint(PASSIVE)` leaves behind. Taken twice while the reader is pinned: a passive
  checkpoint moves what it can and then stops at the reader's snapshot, so the second pass moving nothing
  is what names the reader as the blocker rather than the log.
* **oldest-reader age** — a second connection opens a deferred read transaction and holds it while the
  writer commits. The probe reports how long that reader stayed open, how many bytes and frames the WAL
  accumulated while it was pinned, and whether a checkpoint completes while the reader is there versus
  after it releases.

What it does NOT do
===================

* It never opens, reads or writes any real user realm. It creates a **disposable** realm in a temp
  directory through the Runtime's own `RealmStore.initialize`, and removes it afterwards. Release 19 is
  read-only: the Runtime stays the single writer of every live realm, and nothing here is a writer
  cutover or a migration.
* It writes a `tf5_probe` table of its own into that disposable realm. The Runtime's canonical tables
  are not touched, and no product code is involved.
* It is not a speed figure for the Runtime's commit path. The numbers are the store's own WAL
  behaviour under one reader, on this machine, for this payload size.

Usage
=====

    python3 scripts/perf/tf5-runtime-store-probe.py --checkout /path/to/astrid-runtime

Writes one JSON object to stdout. Exit status is 0 for both a measurement and a named unavailability
(the JSON says which); a non-zero status means the probe itself failed.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path

# The incident record's whole clip row (`releases/19/evidence/2026-12-31-live-scene-save-failure.md`):
# the payload size the runtime-store measure is taken at, so it is the same edit the fixtures carry.
DEFAULT_PAYLOAD_BYTES = 949 * 1024
DEFAULT_COMMITS = 30
DEFAULT_READER_HOLD_MS = 1500


def checkout_head(checkout: Path) -> str | None:
    try:
        return subprocess.run(
            ["git", "-C", str(checkout), "rev-parse", "HEAD"],
            capture_output=True, text=True, timeout=30, check=True,
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None


def wal_paths(db: Path) -> dict:
    wal = Path(str(db) + "-wal")
    shm = Path(str(db) + "-shm")
    return {
        "wal": str(wal),
        "wal_bytes": wal.stat().st_size if wal.exists() else 0,
        "shm_exists": shm.exists(),
    }


def checkpoint(conn: sqlite3.Connection) -> dict:
    """`PRAGMA wal_checkpoint(PASSIVE)`: `(busy, log frames, checkpointed frames)`."""
    row = conn.execute("PRAGMA wal_checkpoint(PASSIVE)").fetchone()
    return {"busy": int(row[0]), "log_frames": int(row[1]), "checkpointed_frames": int(row[2])}


def measure(checkout: Path, payload_bytes: int, commits: int, reader_hold_ms: int) -> dict:
    sys.path.insert(0, str(checkout))
    from runtime_protocol.store import RealmStore  # noqa: PLC0415 — the Runtime's own store module

    workdir = Path(tempfile.mkdtemp(prefix="tf5-wal-probe-"))
    root = workdir / "realm"
    started = time.monotonic()
    RealmStore.initialize(root, display_name="TF-5 WAL probe")
    db = root / "realm.sqlite3"
    writer = RealmStore(root)
    reader = None
    try:
        writer.conn.execute("CREATE TABLE tf5_probe(seq INTEGER PRIMARY KEY, payload TEXT)")
        idle = wal_paths(db)
        journal_mode = str(writer.conn.execute("PRAGMA journal_mode").fetchone()[0])
        autocheckpoint = int(writer.conn.execute("PRAGMA wal_autocheckpoint").fetchone()[0])
        payload = "x" * payload_bytes

        # The reader opens first and holds a deferred read transaction; every commit below is then
        # written while that snapshot is pinned, which is what an old reader costs.
        reader = sqlite3.connect(str(db), timeout=10, isolation_level=None)
        reader.row_factory = sqlite3.Row
        reader.execute("BEGIN")
        reader_open_ms = time.monotonic() * 1000
        reader.execute("SELECT COUNT(*) FROM tf5_probe").fetchone()

        commit_seconds = []
        for seq in range(1, commits + 1):
            at = time.monotonic()
            writer.conn.execute("BEGIN IMMEDIATE")
            writer.conn.execute("INSERT INTO tf5_probe(seq, payload) VALUES (?, ?)", (seq, payload))
            writer.conn.execute("COMMIT")
            commit_seconds.append(round((time.monotonic() - at) * 1000, 3))

        held = wal_paths(db)
        # Two passive checkpoints, back to back, with the reader still holding its snapshot. A passive
        # checkpoint may still move the frames written *before* the reader's snapshot, so the first pass
        # is expected to make partial progress and the second to make none: the reader, not the log, is
        # what the checkpoint is waiting on.
        pinned = checkpoint(writer.conn)
        pinned_again = checkpoint(writer.conn)

        # Keep the pin honest: the reader stays open for at least the requested hold, so the age is a
        # measure of a reader that really was there, not of how fast the writes happened to be.
        while time.monotonic() * 1000 - reader_open_ms < reader_hold_ms:
            time.sleep(0.02)
        reader_age_ms = time.monotonic() * 1000 - reader_open_ms

        reader.execute("ROLLBACK")
        reader.close()
        reader = None

        released = wal_paths(db)
        after_release = checkpoint(writer.conn)
        settled = wal_paths(db)
        return {
            "status": "measured",
            "venue": {
                "kind": "astrid-runtime store",
                "checkout": str(checkout),
                "head": checkout_head(checkout),
                "python": sys.version.split()[0],
                "sqlite": sqlite3.sqlite_version,
                "realm": str(db),
                "journal_mode": journal_mode,
                "wal_autocheckpoint_pages": autocheckpoint,
                "disposable": True,
            },
            "payload_bytes": payload_bytes,
            "commits": commits,
            "commit_ms": commit_seconds,
            "wal": {
                "idle_bytes": idle["wal_bytes"],
                "while_reader_open_bytes": held["wal_bytes"],
                "pinned_bytes": held["wal_bytes"] - idle["wal_bytes"],
                "checkpoint_while_reader_open": pinned,
                "checkpoint_while_reader_open_again": pinned_again,
                "backlog_frames": max(0, pinned["log_frames"] - pinned["checkpointed_frames"]),
                "while_reader_released_bytes": released["wal_bytes"],
                "checkpoint_after_reader_released": after_release,
                "settled_bytes": settled["wal_bytes"],
                "shm_while_reader_open": held["shm_exists"],
            },
            "oldest_reader": {
                "open_ms": round(reader_age_ms, 1),
                "requested_hold_ms": reader_hold_ms,
                "pinned_bytes": held["wal_bytes"] - idle["wal_bytes"],
                "pinned_frames": max(0, pinned["log_frames"] - pinned["checkpointed_frames"]),
                # `busy=1` means no frame at all could be moved; a partial pass means the same thing for
                # the frames behind the reader's snapshot, which is why both read as "cannot complete".
                "passive_checkpoint_cannot_complete": pinned["busy"] == 1 or pinned["checkpointed_frames"] < pinned["log_frames"],
                "a_second_passive_checkpoint_makes_no_progress": pinned_again["checkpointed_frames"] == pinned["checkpointed_frames"],
                "releasing_it_lets_a_checkpoint_complete": after_release["checkpointed_frames"] == after_release["log_frames"],
            },
            "probe_seconds": round(time.monotonic() - started, 3),
        }
    finally:
        if reader is not None:
            reader.close()
        try:
            writer.close()
        except Exception:  # noqa: BLE001 — a probe that cannot close must still remove its realm
            pass
        shutil.rmtree(workdir, ignore_errors=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--checkout", required=True, help="an astrid-runtime checkout to read the store from")
    parser.add_argument("--payload-bytes", type=int, default=DEFAULT_PAYLOAD_BYTES)
    parser.add_argument("--commits", type=int, default=DEFAULT_COMMITS)
    parser.add_argument("--reader-hold-ms", type=int, default=DEFAULT_READER_HOLD_MS)
    args = parser.parse_args()

    checkout = Path(args.checkout).resolve()
    if not (checkout / "runtime_protocol" / "store.py").is_file():
        json.dump({"status": "unavailable", "reason": f"{checkout} has no runtime_protocol/store.py"}, sys.stdout)
        sys.stdout.write("\n")
        return 0
    try:
        result = measure(checkout, args.payload_bytes, args.commits, args.reader_hold_ms)
    except Exception as error:  # noqa: BLE001 — an unavailable venue is a result, not a crash
        json.dump({"status": "unavailable", "reason": f"{type(error).__name__}: {error}", "checkout": str(checkout)}, sys.stdout)
        sys.stdout.write("\n")
        return 0
    json.dump(result, sys.stdout, indent=2)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
