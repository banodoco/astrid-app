"""Empty timelines in a real Runtime daemon with the real Agent timeline provider, for App integration tests.

Usage: real_runtime_timeline.py <scratch root> <timeline count> <Agent checkout> <Runtime checkout>

Prints one JSON line (endpoint, token, project, timelines), then serves until stdin closes. It uses the two
products' own modules only, so any interpreter that can run them runs this: no test dependency is involved.
"""
import json
import secrets
import sys
import urllib.request
from pathlib import Path

root, count, agent, runtime = Path(sys.argv[1]), int(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4])
# Ahead of whatever checkouts the interpreter has installed.
sys.path[:0] = [str(runtime), str(agent)]

import astrid
import runtime_protocol
from runtime_protocol.daemon import RuntimeDaemon
from runtime_protocol.store import RealmStore

for module, checkout in ((runtime_protocol, runtime), (astrid, agent)):
    if not Path(module.__file__).resolve().is_relative_to(checkout.resolve()):
        raise SystemExit(f"{module.__name__} was imported from {module.__file__}, not from {checkout}")

support = root / "support"
support.mkdir(mode=0o700)
realm = root / "realm"
RealmStore.initialize(realm).close()
daemon = RuntimeDaemon(realm, support_root=support, authoring_profile="astrid").start()
try:
    project = daemon.service.create_project({"slug": "app-integration", "name": "App integration"})["id"]
    timelines = [f"film-{index}" for index in range(count)]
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
