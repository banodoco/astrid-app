import { useCallback, useEffect, useLayoutEffect, useMemo } from 'react';
import { userSelectTimelineClip } from '@/shared/state/selectionStore.ts';
import { HeroOutput } from './journey/HeroOutput';
import { useConversationWindow } from './journey/ConversationWindow';
import { usePublicAstridExample } from './publicAstridExample.tsx';
import {
  formatPublicAstridExampleClipCount,
  formatPublicAstridExampleDuration,
} from './publicAstridExampleSelection.ts';
import {
  createInitialScriptedReplayState,
  deriveScriptedReplayPresentation,
} from './replay/scriptedReplay.ts';

export function PublicAstridScriptedConversation({
  onReady,
  onOpenVerifiedResult,
  active = true,
}: {
  onReady?: () => void;
  onOpenVerifiedResult: () => void;
  /** Host visibility hint; the static transcript preserves its scroll position across entries. */
  active?: boolean;
}) {
  const example = usePublicAstridExample();
  const { setOpening } = useConversationWindow() ?? {};
  const presentation = useMemo(
    () => deriveScriptedReplayPresentation(example.script, createInitialScriptedReplayState()),
    [example.script],
  );
  useEffect(() => {
    // The first exchange is installed before the editor reveals the window.
    onReady?.();
  }, [onReady]);

  const verifiedResultTarget =
    example.providerBinding.state === 'verified' && example.verifiedResult.state === 'verified'
      ? example.resultTarget
      : null;
  const openVerifiedResult = useCallback(() => {
    if (!verifiedResultTarget) return;
    userSelectTimelineClip(verifiedResultTarget.clipId, { additive: false });
    onOpenVerifiedResult();
  }, [onOpenVerifiedResult, verifiedResultTarget]);

  useLayoutEffect(() => {
    if (!setOpening) return;
    setOpening({
      request: presentation.request,
      reply: presentation.response,
      result: (
        <article className="astrid-example-result" aria-label={`${example.metadata.title} project`}>
          <img src={example.metadata.posterUrl} alt="" />
          <div>
            <strong>{example.metadata.title}</strong>
            <span>
              {formatPublicAstridExampleDuration(example.timelineSummary.durationSeconds)} ·{' '}
              {formatPublicAstridExampleClipCount(example.timelineSummary.clipCount)}
            </span>
            {verifiedResultTarget && <p>Verified {example.metadata.title} result available.</p>}
            {verifiedResultTarget && (
              <button type="button" className="astrid-result-handoff-button" onClick={openVerifiedResult}>
                Open in Workspace Preview
              </button>
            )}
          </div>
          {!verifiedResultTarget && <HeroOutput active={active} />}
        </article>
      ),
      active,
    });
    return () => setOpening(undefined);
  }, [setOpening, presentation, example, verifiedResultTarget, openVerifiedResult, active]);
  return null;
}
