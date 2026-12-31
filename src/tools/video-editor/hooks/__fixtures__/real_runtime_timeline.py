"""Empty timelines in a real Runtime daemon with the real Agent timeline provider, for App integration tests.

Prints one JSON line (endpoint, token, project, timelines), then serves until stdin closes.
Run with the Agent checkout on PYTHONPATH and ASTRID_RUNTIME_CHECKOUT set.
"""
import json
import secrets
import sys
import urllib.request
from pathlib import Path

from tests.helpers.runtime import new_runtime_daemon

root = Path(sys.argv[1])
support = root / "support"
support.mkdir(mode=0o700)
daemon = new_runtime_daemon(root / "realm", support_root=support, authoring_profile="astrid").start()
try:
    project = daemon.service.create_project({"slug": "app-integration", "name": "App integration"})["id"]
    timelines = [f"film-{index}" for index in range(int(sys.argv[2]))]
    for timeline in timelines:
        daemon.service.create_timeline(project, timeline, idempotency_key=timeline)
    # The product connector role: the App refuses to run as the owner.
    token = secrets.token_urlsafe(24)
    urllib.request.urlopen(urllib.request.Request(daemon.endpoint + "/v1/credentials", method="POST",
        data=json.dumps({"actor_id": "app-integration", "credential": token, "scope": "astrid"}).encode(),
        headers={"Authorization": "Bearer " + daemon.token, "Content-Type": "application/json"}), timeout=30).close()
    print(json.dumps({"endpoint": daemon.endpoint, "token": token, "project": project, "timelines": timelines}), flush=True)
    sys.stdin.read()
finally:
    daemon.stop()
