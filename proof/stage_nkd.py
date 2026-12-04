import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

from astrid.installer.backend import Backend

# Isolated hosted Linux only. Neither staging nor the receipt probe starts services.
manifest_path, witness_path, poms_path, work_path, report_path = map(Path, sys.argv[1:])
work = work_path.resolve()
report = report_path.resolve()
program, home = work / 'program', work / 'home'
for directory in (program, home, report):
    directory.mkdir(parents=True, exist_ok=True)
os.environ.update(HOME=str(home), USERPROFILE=str(home), ASTRID_NO_BROWSER='1',
                  XDG_CONFIG_HOME=str(home / '.config'), XDG_DATA_HOME=str(home / '.local/share'),
                  XDG_STATE_HOME=str(home / '.local/state'))
os.environ.pop('ASTRID_PACKS_PATH', None)
assert Path.home() == home
assert not (program / 'current').exists()
manifest_bytes = manifest_path.read_bytes()
manifest_hash = hashlib.sha256(manifest_bytes).hexdigest()
assert manifest_hash == '40564150cee3b20431a0db395182440736ad5f4207653dc5ce809d0609fb6a63'
manifest = json.loads(manifest_bytes)
expected_source = '81dcf0b499217532140b3392b723b28575e6f7af'
expected_digests = {
    'astrid_motion': 'be6abd1feb9759eca56364c6a2ccded470977aaf965a8e208cdd4f1bedcf77cf',
    'h3_nkd_steering': 'faeb64cae20990eb1c8859f299dac7e5c623df22ddaec33d218cbee90df22c52',
}
assert set(manifest['packs']) == set(expected_digests)
for pack, digest in expected_digests.items():
    assert manifest['packs'][pack] == {
        'repo': 'https://github.com/banodoco/poms_packs', 'commit': expected_source,
        'digest_rule': 'pack-tree-v1', 'digest': digest,
    }
uv = shutil.which('uv')
assert uv
backend = Backend(program, report / 'stage.log', Path(uv))
version = backend.stage(manifest, program, work / 'data')
staged_manifest = json.loads((version.root / 'manifest.json').read_bytes())
assert staged_manifest == manifest
prepared = json.loads((version.root / 'default-packs-prepared.json').read_bytes())
assert set(prepared['proofs']) == set(expected_digests)
consent = prepared['proofs']['h3_nkd_steering']['permissions']
assert consent['commit'] == expected_source
assert consent['digest'] == expected_digests['h3_nkd_steering']
shutil.copyfile(version.root / 'default-packs-prepared.json', report / 'prepared.json')

assert subprocess.check_output(['git', '-C', str(poms_path), 'rev-parse', 'HEAD'], text=True).strip() == expected_source
with (report / 'cs11-witness.log').open('w') as log:
    completed = subprocess.run([version.python, '-I', witness_path, '--scratch', work,
                                '--version', version.root, '--home', home,
                                '--source-checkout', poms_path.resolve(),
                                '--source-commit', expected_source, '--output', work / 'cs11.json'],
                               stdout=log, stderr=subprocess.STDOUT, check=False)
if (work / 'cs11.json').exists():
    shutil.copyfile(work / 'cs11.json', report / 'cs11.json')
if completed.returncode:
    print((report / 'cs11-witness.log').read_text(), file=sys.stderr)
    raise SystemExit(completed.returncode)
receipt = json.loads((work / 'cs11.json').read_bytes())
assert receipt['manifest'] == manifest
assert len(receipt['cases']) == 8 and all(case['status'] == 'PASS' for case in receipt['cases'])
assert any(case['name'] == 'fresh-default-delivery' for case in receipt['cases'])
print('PASS all eight CS-11 fresh-install cases on the actual candidate manifest')
