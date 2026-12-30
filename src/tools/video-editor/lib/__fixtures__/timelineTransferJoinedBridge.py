"""The Agent worker and Runtime half of the joined timeline-transfer proof (timeline-transfer.joined.test.ts).

Starts an isolated Runtime daemon on a temporary realm, saves a genuinely inline-only live-scene head through Runtime's own
import command, and runs the real ``GenericPackHost`` on ``daemon.worker_token`` so the App's own export/import actions
(``rendering.timeline_export_plan`` / ``rendering.timeline_prepare_import``) are leased and executed by the worker, as in a
deployment. The App talks to the daemon directly; this process only reports what the App needs, on stdout, one JSON line
each, and obeys one JSON command per stdin line:

  {"cmd": "admit", "project": ..., "timelines": [...]}  stop the host and daemon, then admit ``rendering.render`` through
                                                         Runtime's ``create_task`` against each restored head
  {"cmd": "stop"}                                     clean shutdown

Environment: BRIDGE_AGENT, BRIDGE_RUNTIME (checkouts), BRIDGE_WORK (an empty temporary directory it owns),
BRIDGE_APP_SCOPES (the App connector's scopes, as a JSON list: the credential it is given carries exactly those).
"""
from __future__ import annotations

import copy
import hashlib
import io
import json
import os
import sys
import threading
import time
import traceback
from pathlib import Path

sys.dont_write_bytecode = True
os.environ.setdefault("PYTHONDONTWRITEBYTECODE", "1")
AGENT, RUNTIME, WORK = (Path(os.environ[name]).resolve() for name in ("BRIDGE_AGENT", "BRIDGE_RUNTIME", "BRIDGE_WORK"))
for root in (RUNTIME, AGENT):
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
os.environ["ASTRID_INTERNAL_INVOCATION"] = "1"

# Product code may print; only this channel carries the protocol.
_out = os.fdopen(os.dup(1), "w", buffering=1)
os.dup2(2, 1)


def emit(value: dict) -> None:
    _out.write(json.dumps(value) + "\n")
    _out.flush()


MP3 = b"ID3-not-really-an-mp3"
HTML = "<!doctype html><html><body>exported inline scene</body></html>"


def digest(data: str | bytes) -> str:
    return hashlib.sha256(data.encode() if isinstance(data, str) else data).hexdigest()


def inline_scene() -> dict:
    """The inline envelope exactly as ``import_prepared_scene`` writes it."""
    html = HTML.encode()
    entry = {"object_id": "sha256:" + digest(html), "digest": "sha256:" + digest(html), "media_type": "text/html",
             "size": len(html), "filename": "scene.html"}
    body = json.dumps({"manifest": {"formatVersion": 1, "entry": "scene.html", "duration": 100, "authoredFps": 30},
                       "entry": entry, "assets": []}, ensure_ascii=False, separators=(",", ":"))
    revision = "sha256:" + digest(body)
    return {"revision": revision, "source": {"objectId": revision, "revision": revision}, "packageBody": body, "html": HTML}


def bundle(scene: dict) -> dict:
    document = json.loads((AGENT / "tests/editing_scenarios/fixtures/empty.json").read_text(encoding="utf-8"))
    document["project_id"], document["timeline_id"] = "source-project", "main"
    document["placements"], document["shots"] = [], {}
    clip = {"id": "scene", "clipType": "haus.astrid.liveScene", "track": "V1", "at": 0, "from": 0, "to": 100,
            "app": {"liveScene": scene}}
    music = {"id": "music", "clipType": "media", "track": "A1", "at": 0, "from": 0, "to": 30, "asset": "music"}
    document["parent"]["clips"] = [clip, music]
    document["parent"]["config"]["clips"] = copy.deepcopy([clip, music])
    document["parent"]["registry"] = {"assets": {"music": {"media_id": "sha256:" + digest(MP3)}}}
    return document


def admit_canonical_render(realm: Path, project_id: str, timeline_id: str) -> dict:
    """``rendering.render`` through ``create_task`` against the restored head, as the App's timeline_ref does."""
    from runtime_protocol.service import RuntimeService

    service = RuntimeService(realm)
    try:
        capability = "sha256:" + digest("rendering.render")
        service.register_capability({"capability_id": "rendering.render", "definition_digest": capability})
        # An executor the realm already knows (the daemon's own worker profile) must present the current runtime epoch.
        service.register_executor({"executor_id": "worker", "capabilities": ["rendering.render"],
                                   "runtime_epoch": service.store._current_runtime_epoch()})
        version = service.get_project_timeline(project_id, timeline_id)["version"]
        head = service.store.conn.execute(
            "SELECT revision_id FROM parent_composition_heads WHERE project_id=? AND timeline_id=?",
            (project_id, timeline_id)).fetchone()["revision_id"]
        occurrences = service.get_project_parent_composition_revision(project_id, timeline_id, head)["payload"]["occurrences"]
        return service.create_task({
            "project": project_id, "capability_id": "rendering.render", "capability_digest": capability,
            "input_object_ids": [], "idempotency_key": "render-" + timeline_id,
            "spec": {"family": "render", "params": {
                "timeline_ref": timeline_id, "expected_version": version, "canonical_project_id": project_id,
                "canonical_parent_document_id": timeline_id, "canonical_head_revision_id": head,
                "canonical_occurrence_ids": [item.get("occurrence_id") for item in occurrences],
                "selector": "rendering.remotion"}},
        })
    finally:
        service.close()


def main() -> int:
    from astrid.core.execution.generic_host import GenericPackHost, RuntimeProtocolClient
    from astrid.sdk.client import _REQUIRED_SCOPES
    from astrid.sdk.remote import RemoteAstridClient
    from astrid.sdk.timeline_export import inventory_elements
    from astrid.sdk.timeline_import_prepare import prepare_import
    from astrid.sdk.timeline_live_scenes import live_scene_objects
    from astrid.sdk.workspace_client import WorkspaceClient
    from runtime_protocol.daemon import RuntimeDaemon
    from runtime_protocol.store import RealmStore

    realm, support = WORK / "realm", WORK / "support"
    support.mkdir(parents=True)
    support.chmod(0o700)
    RealmStore.initialize(realm).close()
    daemon = RuntimeDaemon(realm, support_root=support)
    stopped = threading.Event()
    host = None
    host_thread = None
    try:
        daemon.start()
        assert daemon.worker_token and daemon.worker_token != daemon.token
        # The App's own connector role: neither the owner nor the pack host, exactly the scopes the App asks for.
        app_token, _ = daemon.credentials.provision("astrid-app-joined", json.loads(os.environ["BRIDGE_APP_SCOPES"]))

        workspace = WorkspaceClient(daemon.endpoint, daemon.token)
        workspace.health()
        workspace.handshake("joined-transfer-bridge", "1", sorted(_REQUIRED_SCOPES))
        client = RemoteAstridClient(workspace)

        def project(slug: str) -> str:
            created = client.projects.create(slug=slug, name=slug, idempotency_key="project-" + slug)
            assert created.ok, created.error
            return created.data["project_id"]

        source, target = project("source"), project("target")
        stored = client.media.import_stream(
            project=source, stream=io.BytesIO(MP3), size=len(MP3), filename="score.mp3", media_type="audio/mpeg",
            expected_digest="sha256:" + digest(MP3), idempotency_key="source-music")
        assert stored.ok, stored

        # Runtime's own import command saves the head; the standalone scene objects are never stored.
        scene = inline_scene()
        document = bundle(scene)
        by_role = {item.role: item.digest for item in live_scene_objects(document).values()}
        manifest = {"format": "astrid.timeline/1", "name": "Inline only", "media": [], "transcripts": [],
                    "elements": inventory_elements(document)}
        prepared = prepare_import(document, manifest, [], source)
        committed = client.timelines.import_timeline(source, {**prepared, "source": {"via": "cli"}}, idempotency_key="inline-head")
        assert committed.ok, committed.error

        host = GenericPackHost(
            pack_roots=[AGENT / "astrid" / "packs"],
            client=RuntimeProtocolClient(daemon.endpoint, daemon.worker_token),
            executor_id="astrid-pack-host",
            attempt_base=WORK / "attempts",
        )
        capabilities = ("rendering.timeline_export_plan", "rendering.timeline_prepare_import")
        host.discover()
        for capability in capabilities:
            host.preflight(capability)
        host.register(deliberate=True)

        def serve() -> None:
            while not stopped.is_set():
                try:
                    leased = host.run(once=True)
                except Exception as error:  # a failed attempt is the task's failure, reported to the App through its task
                    emit({"event": "host_error", "error": f"{type(error).__name__}: {error}"})
                    leased = []
                if not leased:
                    time.sleep(0.05)

        host_thread = threading.Thread(target=serve, name="joined-bridge-host", daemon=True)
        host_thread.start()

        emit({
            "event": "ready", "endpoint": daemon.endpoint, "appToken": app_token, "workerToken": daemon.worker_token,
            "realmId": daemon.service.realm["id"],
            "source": {"project": source, "timeline": prepared["timeline_id"], "sceneDigests": sorted(by_role.values()),
                       "packageDigest": by_role["package"], "entryDigest": by_role["entry"], "musicDigest": digest(MP3)},
            "target": {"project": target}, "html": HTML, "packageBody": scene["packageBody"],
        })

        for line in sys.stdin:
            command = json.loads(line)
            if command["cmd"] == "stop":
                break
            if command["cmd"] == "admit":
                stopped.set()
                host_thread.join(timeout=60)
                host.shutdown()
                host = None
                daemon.stop()
                tasks = [admit_canonical_render(realm, command["project"], timeline)["task"] for timeline in command["timelines"]]
                emit({"event": "admitted", "tasks": [
                    {"inputObjectIds": task["spec"]["input_object_ids"],
                     "sceneObjects": task["spec"]["spec"]["inputs"]["timeline_authority"]["scene_objects"]} for task in tasks]})
                break
        return 0
    finally:
        stopped.set()
        if host_thread is not None:
            host_thread.join(timeout=60)
        if host is not None:
            host.shutdown()
        daemon.stop()


if __name__ == "__main__":
    try:
        status = main()
    except Exception as error:  # the parent reads this, not a traceback buried in stderr
        emit({"event": "fatal", "error": f"{type(error).__name__}: {error}\n{traceback.format_exc()}"})
        raise
    sys.exit(status)
