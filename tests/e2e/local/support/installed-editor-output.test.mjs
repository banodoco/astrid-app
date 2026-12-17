import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { audio, checkOutput, compareAudio, compareFrame, frame, sha } from './installed-editor-output.mjs';

test('output', () => {
  const bytes = Buffer.from('authoritative export');
  const common = { task_id: 't', run_id: 'run', attempt_id: 'a', project_id: 'project' };
  const digest = 'sha256:' + sha(bytes);
  const output = { media_type: 'video/mp4', digest, size: bytes.length };
  const target = { kind: 'default' };
  const expected = { ...common, capability_id: 'rendering.render', runtime_epoch: 2, executor_id: 'owned',
    renderer: 'rendering.ffmpeg', target, timeline_id: 'film', revision_id: 'saved' };
  const task = { ...common, state: 'succeeded', lease_fence: 3, runtime_epoch: 2, capability_id: expected.capability_id,
    spec: { spec: { params: { timeline_ref: 'film' }, inputs: { timeline_authority: { parent_revision_id: 'saved' } },
      output_policy: { destination: 'download' } } },
    result: { outputs: [output], renderer_selection: { selector: 'rendering.ffmpeg' } } };
  const association = { ...common, ...output, association_id: 'assoc', state: 'available', ordinal: 0,
    version: 1, lifecycle: { state: 'available', version: 1 }, object_id: digest,
    provenance: { task_id: 't', attempt_id: 'a', runtime_epoch: 2, executor_id: 'owned', capability_id: expected.capability_id, fence: 3 } };
  checkOutput(task, association, expected, bytes);
  for (const key of ['task_id', 'run_id', 'project_id', 'attempt_id', 'digest', 'size', 'object_id', 'ordinal', 'media_type', 'state', 'association_id']) {
    assert.throws(() => checkOutput(task, { ...association, [key]: null }, expected, bytes), key);
  }
  for (const key of ['runtime_epoch', 'executor_id', 'fence', 'attempt_id']) {
    const wrong = structuredClone(association);
    wrong.provenance[key] = 'stale';
    assert.throws(() => checkOutput(task, wrong, expected, bytes), key);
  }
  for (const change of [{ revision_id: 'old' }, { timeline_id: 'other' }, { renderer: 'fallback' }])
    assert.throws(() => checkOutput(task, association, { ...expected, ...change }, bytes));
  assert.throws(() => checkOutput(task, association, expected, Buffer.alloc(bytes.length)));
  assert.throws(() => checkOutput({ ...task, result: { outputs: [] } }, association, expected, bytes));
  assert.throws(() => checkOutput({ ...task, result: { ...task.result, outputs: [output, output] } }, association, expected, bytes));
  const generated = structuredClone(task);
  generated.capability_id = 'images';
  generated.result.outputs = [{ ...output, ordinal: 0, is_primary: true }];
  const source = structuredClone(association);
  source.provenance.capability_id = 'images';
  const pin = { ...expected, association: source, capability_id: 'images', placement: 'local', endpoint: 'http://127.0.0.1:7777' };
  checkOutput(generated, source, pin, bytes);
  assert.throws(() => checkOutput(generated, source, { ...pin, placement: 'auto' }, bytes));
  assert.throws(() => checkOutput(generated, source, { ...pin, endpoint: 'https://example.org' }, bytes));
  generated.result.outputs[0].is_primary = false;
  assert.throws(() => checkOutput(generated, source, pin, bytes));
});

test('frames', () => {
  const shot = Buffer.alloc(96 * 54 * 3, 70), other = Buffer.alloc(shot.length, 180), time = Buffer.alloc(shot.length, 120);
  assert.equal(compareFrame(shot, shot, other, time).match, 0);
  for (const bad of [other, time, Buffer.alloc(0)]) assert.throws(() => compareFrame(bad, shot, other, time));
  assert.throws(() => compareFrame(shot, shot, other, shot));
});

test('audio', () => {
  const chime = Array.from({ length: 4000 }, (_, i) => Math.sin(i * i / 10000) * 0.5);
  const offset = [...chime.slice(400), ...chime.slice(0, 400)];
  const silence = chime.map(() => 0);
  compareAudio(chime, chime, offset);
  assert.throws(() => compareAudio(silence, chime, offset));
  assert.throws(() => compareAudio(offset, chime, silence));
  assert.throws(() => compareAudio(chime, chime, chime));
});

test('decode', () => {
  const media = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x54:duration=1',
    '-f', 'lavfi', '-i', 'sine=duration=1:sample_rate=8000', '-c:v', 'ffv1', '-c:a', 'pcm_s16le', '-f', 'matroska', 'pipe:1']);
  assert.notDeepEqual(frame(media, 0), frame(media, 0.6));
  assert.ok(audio(media, 0).some(value => value > 0.01));
  assert.throws(() => frame(media, 2));
  assert.throws(() => audio(media, 2));
  assert.throws(() => frame(Buffer.from('not media'), 0));
  assert.throws(() => audio(Buffer.alloc(0), 0));
});
