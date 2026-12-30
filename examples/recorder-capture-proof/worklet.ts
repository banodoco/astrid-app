/**
 * The one thing the capture worklet needs from its host: a module loaded from a
 * Blob URL.
 *
 * The engine makes its processor's module source a Blob and calls
 * `audioWorklet.addModule` on the object URL, then takes the processor by name.
 * Whether that works depends on the host's content security policy and on the
 * page having been clicked, neither of which the pack can see — so both are
 * measured here, on the real page, with the pack's own source of truth.
 */
import { VOICE_SAMPLE_RATE, WORKLET_NAME, WORKLET_SOURCE } from '@astrid/packs/recorder/ui/recorder/voiceCapture';

/** What one attempt at the worklet did. */
export interface WorkletResult {
  /** The pack module the source came from, so a stub can never be mistaken for it. */
  readonly source: 'pack' | 'fallback';
  readonly sourceBytes: number;
  readonly loaded: boolean;
  readonly nodeCreated: boolean;
  readonly blocks: number;
  readonly samples: number;
  readonly peak: number;
  readonly done: boolean;
  readonly contextState: string;
  readonly sampleRate: number;
  readonly failure: string | null;
}

/** A processor that does nothing but report, for when the pack's own is not in the checkout. */
const FALLBACK_SOURCE = `
class ProofCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ported = 0;
    this.port.onmessage = () => { this.ported += 1; this.port.postMessage('done'); };
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (input) this.port.postMessage({ peak: 0, block: new Float32Array(input.length) });
    return true;
  }
}
registerProcessor('${WORKLET_NAME}', ProofCapture);
`;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Load the processor from a Blob URL, run it on the microphone, and report what happened. */
export async function workletCheck(
  options: { readonly source?: 'pack' | 'fallback'; readonly seconds?: number } = {},
): Promise<WorkletResult> {
  const source = options.source === 'fallback' ? FALLBACK_SOURCE : WORKLET_SOURCE;
  const url = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
  let loaded = false;
  let nodeCreated = false;
  let blocks = 0;
  let samples = 0;
  let peak = 0;
  let done = false;
  let failure: string | null = null;
  let context: AudioContext | null = null;
  try {
    context = new AudioContext({ sampleRate: VOICE_SAMPLE_RATE });
    const worklet = context.audioWorklet;
    if (worklet === undefined) throw new Error('this browser has no audioWorklet');
    await worklet.addModule(url);
    loaded = true;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    const node = new AudioWorkletNode(context, WORKLET_NAME, {
      channelCount: 1,
      channelCountMode: 'explicit',
      outputChannelCount: [1],
    });
    nodeCreated = true;
    node.port.onmessage = (event: MessageEvent) => {
      const data = event.data as 'done' | { peak: number; block?: Float32Array };
      if (data === 'done') {
        done = true;
        return;
      }
      blocks += 1;
      peak = Math.max(peak, data.peak);
      if (data.block) samples += data.block.length;
    };
    const sink = context.createGain();
    sink.gain.value = 0;
    context.createMediaStreamSource(stream).connect(node);
    node.connect(sink);
    sink.connect(context.destination);
    await context.resume();
    node.port.postMessage('keep');
    await wait((options.seconds ?? 1.5) * 1000);
    node.port.postMessage('stop');
    for (let waited = 0; waited < 1000 && !done; waited += 50) await wait(50);
    stream.getTracks().forEach((track) => track.stop());
  } catch (error) {
    failure = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  } finally {
    // The engine revokes the URL once the module is loaded; this proves it is safe after.
    URL.revokeObjectURL(url);
    if (context !== null) await context.close().catch(() => undefined);
  }
  return {
    source: options.source === 'fallback' ? 'fallback' : 'pack',
    sourceBytes: new Blob([source]).size,
    loaded,
    nodeCreated,
    blocks,
    samples,
    peak,
    done,
    contextState: context?.state ?? 'none',
    sampleRate: context?.sampleRate ?? 0,
    failure,
  };
}
