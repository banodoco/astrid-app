"""US-PH: build the pinned corpus through the real Agent/Runtime commit contract."""
import copy
import hashlib
import json
import sys
from pathlib import Path

from astrid.core.receipts.canonical import canonical_json
from astrid.sdk.client import AstridClient
from astrid.sdk.timeline.capture import capture_track_create
from astrid.sdk.timeline.commands import execute
from astrid.sdk.timeline.commit import bundle_from_document
from astrid.sdk.timeline._doc_patch import Closure, allocations, apply_change, value_at
from astrid.sdk.timeline.native_initialize import capture_initialize
from astrid.sdk.timeline.native_occurrence_create import capture_occurrence_create

case = json.loads(sys.argv[1])
source = json.loads(Path(case['document_path']).read_text())
bundle_from_document(source)  # independently verify the original Agent document
bindings = json.loads(Path(case['binding_path']).read_text())
parent = source['parent_revision']['payload']
shots = {row['shot_id']: row for row in source['shot_revisions']}
internals = {row['revision_id']: row['payload'] for row in source['internal_timeline_revisions']}

def registry(payload):
    result = copy.deepcopy(payload['registry'])
    for asset in result['assets'].values():
        asset.update(bindings[asset['media_id']])
    return result

client = AstridClient.open(endpoint=case['endpoint'], credential=Path(case['credential']),
                           realm_id=case['realm_id'], actor_id=case['actor_id'],
                           client_name='us-p-seed', client_version='1', protocol_version='workspace.v1')
opened = client.timelines.open_bundle(case['project_id'], case['timeline_id'],
                                      revision_id=case['head_revision_id'],
                                      publication_id=case['base_publication_id'])
if not opened.ok:
    raise RuntimeError(str(opened.error))
bundle = opened.data['bundle']
commands = []
pins = [{'media_id': binding['media_id'], 'content_digest': binding['media_id']}
        for binding in bindings.values()]
verified = [{'object_id': pin['media_id'], 'pin': pin} for pin in pins]

def add(command):
    global bundle
    commands.append(command)
    bundle = execute(bundle, [command], verified_media=verified).bundle

def patch(changes, created=None):
    command = {'schema_version': 1, 'op': 'doc.patch', 'version': '1',
               'select': None, 'args': {'changes': changes}}
    if created:
        command['created'] = created
    return command

add(capture_initialize(bundle, name='US-P large shots 616', slug='us-p-large-shots-616',
                       output={'resolution': '1280x720', 'fps': 30, 'file': 'output.mp4',
                               'background': None, 'background_scale': None}))
for track in parent['config']['tracks']:
    if not any(row['id'] == track['id'] for row in bundle['parent']['config']['tracks']):
        add(capture_track_create(bundle, 'parent', {**track, 'label': track['id']}))
# Create the actual managed shot edges with their native operation, never by
# manufacturing revisions or a dependency manifest in the test.
for occurrence in parent['occurrences']:
    shot = shots[occurrence['shot_id']]
    add(capture_occurrence_create(bundle, occurrence['occurrence_id'], occurrence['shot_id'],
                                  name=shot['payload']['name'], track=occurrence['track'],
                                  on=occurrence['placement']['start_ms'] / 1000,
                                  duration=occurrence['duration_ms'] / 1000))

# Use guarded collection replacements rather than hundreds of list inserts
# carrying ever-growing order_before arrays. Allocation claims come from the
# same SDK that will verify them when Runtime executes the commit.
closure = Closure(bundle)
roots, changes, created = {}, [], []

def put(ref, path, value):
    old = roots[ref] if ref in roots else closure.payload(ref)
    before = value_at(old, ref, path)
    if before == {'state': 'present', 'value': value}:
        return
    change = {'op': 'set', 'ref': ref, 'path': path,
              'before': copy.deepcopy(before), 'value': copy.deepcopy(value)}
    after, _ = apply_change(copy.deepcopy(old), change, physical=ref)
    created.extend(row['ref'] for row in allocations(closure, ref, old, after))
    roots[ref] = after
    changes.append(change)

# The corpus uses an exact rational FPS; the installed render/visualize
# readers require a numeric FPS. Adapt the authored rate at the commit boundary.
fps = parent['config']['output']['fps']
if isinstance(fps, dict):
    fps = fps['numerator'] / fps['denominator']
put('parent', ['config', 'output', 'fps'], fps)
put('parent', ['config', 'tracks'], [track for track in bundle['parent']['config']['tracks']
                                     if track['id'] in {row['id'] for row in parent['config']['tracks']}])
put('parent', ['registry'], registry(parent))
# Adapt exactly one legacy effect at the reader boundary. The source does
# not say whether this audio fade is in or out, so do not invent a direction.
# Keep the verified source intact and compare both accepted mirrors to the
# full projected clip list, including every other field of parent-191.
parent_clips = copy.deepcopy(parent['clips'])
legacy_effect_clips = [clip for clip in parent_clips if 'effects' in clip]
assert len(legacy_effect_clips) == 1
legacy_effect_clip = legacy_effect_clips[0]
assert legacy_effect_clip['id'] == 'parent-191' and legacy_effect_clip['track'] == 'audio'
assert legacy_effect_clip['effects'] == [{'duration': 1, 'type': 'fade'}]
del legacy_effect_clip['effects']
put('parent', ['clips'], parent_clips)
for occurrence in parent['occurrences']:
    # The source offset and speed have equivalent rational/scalar encodings;
    # retain the source's placement and duration, while native links stay owned.
    for field in ('placement', 'duration_ms'):
        put('parent', ['occurrences', 'occurrence_id:' + occurrence['occurrence_id'], field], occurrence[field])
for row in closure.document['shot_revisions']:
    authored = shots[row['shot_id']]
    shot_ref = 'shot-revision:' + row['revision_id']
    for field in ('metadata', 'text_bindings'):
        put(shot_ref, [field], authored['payload'][field])
    internal = copy.deepcopy(internals[authored['internal_timeline_revision_id']])
    internal['registry'] = registry(internal)
    put('internal-revision:' + row['internal_timeline_revision_id'], [], internal)

commands.append({'schema_version': 1, 'op': 'media.admit', 'version': '1', 'select': None,
                 'args': {'inputs': [{'pin': pin} for pin in pins]}})
commands.append(patch(changes, created))
label = 'Seed US-P Agent large-shots-616'
reads = [{'kind': 'scope', 'ref': 'timeline', 'path': []}]
steps = [{'id': 'seed-' + str(i), 'label': command['op'], 'intent': label, 'tags': [],
          'command_ordinals': [i], 'patch': copy.deepcopy(command['args']['changes'])
          if command['op'] == 'doc.patch' else [], 'reads': reads} for i, command in enumerate(commands)]
body = {'api_version': 1, 'project_id': case['project_id'], 'timeline_id': case['timeline_id'],
        'base_revision_id': case['head_revision_id'], 'base_publication_id': case['base_publication_id'],
        'commands': commands, 'label': label, 'steps': steps, 'merge': 'atomic',
        'reads': reads, 'dry_run': False, 'source': {'via': 'python'}}
result = client.timelines.commit(case['project_id'], case['timeline_id'], body,
                                 idempotency_key=case['idempotency_key'])
if not result.ok:
    raise RuntimeError(str(result.error))
accepted = result.as_dict()
data, receipt = accepted['data'], accepted['receipt']
assert data['status'] == 'accepted' and receipt['result'] == data
assert data['previous_revision_id'] == case['head_revision_id']
assert data['previous_publication_id'] == case['base_publication_id']
assert data['publisher'] == case['actor_id'] and receipt['receipt_id']
document = data['canonical_document']
assert data['document_digest'] == 'sha256:' + hashlib.sha256(canonical_json(document).encode()).hexdigest()
bundle_from_document(document)
actual = document['parent_revision']['payload']
assert actual['config']['output']['fps'] == fps
assert actual['clips'] == actual['config']['clips'] == parent_clips
assert len(actual['clips']) == 616 and actual['registry'] == registry(parent)
assert len(actual['occurrences']) == 49
for expected, received in zip(parent['occurrences'], actual['occurrences']):
    for field in ('occurrence_id', 'shot_id', 'placement', 'duration_ms', 'track'):
        assert expected[field] == received[field], (field, expected, received)
accepted_internals = {row['revision_id']: row['payload'] for row in document['internal_timeline_revisions']}
assert len(accepted_internals) == len(document['shot_revisions']) == 49
for row in document['shot_revisions']:
    expected = internals[shots[row['shot_id']]['internal_timeline_revision_id']]
    actual_internal = accepted_internals[row['internal_timeline_revision_id']]
    assert actual_internal['clips'] == expected['clips']
    assert actual_internal['registry'] == registry(expected)
assert sum(len(row['clips']) for row in accepted_internals.values()) == 188
print(json.dumps({'revisionId': data['accepted_revision_id'], 'publicationId': receipt['receipt_id']}))
