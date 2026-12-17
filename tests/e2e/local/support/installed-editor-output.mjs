// QJ-4: independent evidence. Do not use the editor renderer or its media cache as the oracle.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export function checkBytes(object, bytes) {
  assert.ok(bytes.length > 0);
  assert.equal(object.size, bytes.length);
  assert.equal(object.digest, 'sha256:' + sha(bytes));
  assert.equal(object.object_id, object.digest);
}

// Runtime's task, claimed executor and managed association are independent reads.
// Generation may have happened before the current Runtime epoch.
export function checkOutput(task, association, expected, bytes) {
  assert.equal(task.state, 'succeeded');
  const binding = task.execution_binding;
  const provenance = association.provenance;
  for (const key of ['task_id', 'run_id', 'attempt_id', 'project_id']) {
    assert.ok(typeof task[key] === 'string' && task[key].length);
    assert.equal(association[key], task[key]);
    if (binding && key !== 'project_id') assert.equal(binding[key], task[key]);
  }
  assert.equal(task.task_id, expected.task_id);
  assert.equal(task.project_id, expected.project_id);
  assert.equal(task.runtime_epoch, expected.runtime_epoch);
  assert.equal(task.capability_id, expected.capability_id);
  assert.ok(Number.isSafeInteger(provenance.fence) && provenance.fence > 0);
  assert.equal(task.lease_fence, provenance.fence);
  assert.ok(typeof provenance.executor_id === 'string' && provenance.executor_id);
  for (const key of ['task_id', 'attempt_id', 'runtime_epoch', 'capability_id']) assert.equal(provenance[key], task[key]);
  assert.equal(provenance.executor_id, expected.executor_id);
  if (binding) {
    for (const key of ['executor_id', 'fence', 'runtime_epoch']) assert.equal(binding[key], provenance[key]);
    assert.ok(['machine', 'default'].includes(binding.target_kind) && !binding.provider_account_ref && !binding.pod_id);
    assert.deepEqual(binding.effective_target ?? binding.resolved_target, expected.target);
    assert.ok(!binding.placement_recovery && !binding.recovery_decision_digest);
  } else {
    assert.equal(task.execution_request, undefined);
    assert.equal(expected.target.kind, 'default');
  }
  assert.equal(association.lifecycle.state, 'available');
  assert.equal(association.lifecycle.version, association.version);
  assert.ok(Number.isSafeInteger(association.version) && association.version > 0);
  assert.ok(association.association_id && association.media_type && association.lifecycle);
  assert.equal(association.state, 'available');
  assert.equal(association.ordinal, 0);
  checkBytes(association, bytes);
  const results = task.result.outputs.filter(output => (output.object_id ?? output.digest) === association.object_id);
  assert.equal(results.length, 1);
  const [result] = results;
  for (const key of ['digest', 'size', 'media_type']) assert.equal(result[key], association[key]);
  if (expected.capability_id === 'rendering.render') {
    const spec = task.spec.spec;
    assert.equal(spec.params.timeline_ref, expected.timeline_id);
    assert.equal(spec.inputs.timeline_authority.parent_revision_id, expected.revision_id);
    assert.equal(spec.output_policy.destination, 'download');
    assert.equal(association.media_type, 'video/mp4');
    assert.equal(task.result.renderer_selection.selector, expected.renderer);
    assert.ok(!task.result.renderer_selection.fallback);
  } else {
    assert.equal(result.is_primary, true);
    assert.equal(result.ordinal, 0);
    assert.deepEqual(association, expected.association);
    assert.equal(expected.placement, 'local');
    assert.equal(new URL(expected.endpoint).hostname, '127.0.0.1');
  }
}

const pixelCount = 96 * 54 * 3;
function decode(input, seconds, args) {
  assert.ok(Number.isFinite(seconds) && seconds >= 0);
  // A local file is seekable. Screenshots and small controls use stdin.
  const pipe = Buffer.isBuffer(input);
  return execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-nostdin', '-protocol_whitelist', pipe ? 'pipe' : 'file',
    '-i', pipe ? 'pipe:0' : input, '-ss', String(seconds), ...args, 'pipe:1'],
  { input: pipe ? input : undefined, timeout: 60_000, maxBuffer: 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
}

export function frame(input, seconds) {
  const pixels = decode(input, seconds, ['-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=96:54:flags=area',
    '-pix_fmt', 'rgb24', '-f', 'rawvideo']);
  assert.equal(pixels.length, pixelCount, 'missing frame');
  return pixels;
}

export function compareFrame(actual, reference, otherShot, otherTime) {
  const error = pixels => {
    assert.equal(pixels.length, pixelCount);
    assert.equal(actual.length, pixelCount);
    const sum = pixels.reduce((s, v, i) => s + (v - actual[i]) ** 2, 0);
    return Math.sqrt(sum / pixelCount) / 255;
  };
  const match = error(reference), wrongShot = error(otherShot), wrongTime = error(otherTime);
  // Both distractors must themselves fail the acceptance threshold.
  assert.ok(match < 0.08 && Math.min(wrongShot, wrongTime) > Math.max(0.08, match + 0.04),
    'wrong or ambiguous shot/time');
  return { match, wrongShot, wrongTime, pixels: sha(actual) };
}

export function audio(input, seconds) {
  const bytes = decode(input, seconds, ['-map', '0:a:0', '-t', '0.5', '-ac', '1', '-ar', '8000', '-f', 's16le']);
  assert.equal(bytes.length, 8000, 'incomplete chime');
  return Array.from({ length: 4000 }, (_, i) => bytes.readInt16LE(2 * i) / 32768);
}

// Normalized correlation tolerates gain changes and up to 10 ms codec delay.
// Require a discriminating offset on the actual film as well as a non-silent source.
export function compareAudio(actual, reference, displaced) {
  assert.equal(reference.length, 4000);
  const rms = a => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
  assert.ok(rms(actual) > 0.005 && rms(reference) > 0.005, 'silence');
  const score = candidate => {
    assert.equal(candidate.length, reference.length);
    let best = 0;
    for (let shift = -80; shift <= 80; shift++) {
      let xy = 0, xx = 0, yy = 0;
      for (let i = 80; i < reference.length - 80; i++) {
        const x = candidate[i + shift], y = reference[i];
        xy += x * y; xx += x * x; yy += y * y;
      }
      best = Math.max(best, xy / Math.sqrt(xx * yy || 1));
    }
    return best;
  };
  const match = score(actual), wrongOffset = score(displaced);
  assert.ok(match > 0.75 && wrongOffset < 0.4, 'wrong or ambiguous chime offset');
  return { match, wrongOffset, rms: rms(actual) };
}
