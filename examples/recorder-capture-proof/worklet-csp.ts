/**
 * The strict-CSP half of the capture proof.
 *
 * The engine loads its capture worklet from a Blob URL. A host that forbids
 * `blob:` scripts would refuse it, and the pack cannot see the host's policy, so
 * this page carries one and tries anyway — with the pack's own module source and
 * with a stand-in. The result is what the engine would hit on such a host: a
 * refusal, or none.
 */
import { workletCheck } from './worklet';

async function run(): Promise<void> {
  const pack = await workletCheck({ source: 'pack', seconds: 1 });
  const fallback = await workletCheck({ source: 'fallback', seconds: 1 });
  // The policy is written into the page's own markup, so the result names the
  // exact one it was measured under.
  const result = { policy: document.documentElement.dataset.policy ?? 'unknown', pack, fallback };
  document.documentElement.dataset.proofResult = JSON.stringify(result);
  document.documentElement.dataset.proofReady = 'ready';
  const say = document.getElementById('say');
  if (say !== null) say.textContent = JSON.stringify(result, null, 2);
}

void run().catch((error: unknown) => {
  document.documentElement.dataset.proofFailed = String(error);
});
