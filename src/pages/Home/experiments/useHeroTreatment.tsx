import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { useConversationWindow } from '../journey/ConversationWindow';
import { HeroOutput } from './HeroOutput';
import { exchanges, original, type Settings } from './heroSettings';
import type { PublicAstridAudience } from '../publicAstridMotion';

const surfaces = [
  '.astrid-player-surface', '.astrid-preview-transport-outlet', '.astrid-inspector-surface',
  '.astrid-timeline-surface', '.astrid-chat-surface', '.astrid-agent-launcher',
].join(',');

// Only direct contact with a product surface counts. Crossing a card or
// moving through the empty space between windows should leave the mix alone.
function useProductIntent(root: RefObject<HTMLElement>, enabled: boolean) {
  const [engaged, setEngaged] = useState(false);
  useEffect(() => {
    const site = root.current;
    if (!enabled || !site) return;
    const inside = (target: EventTarget | null) =>
      target instanceof Element && site.contains(target) && !!target.closest(surfaces);
    let hovering = false;
    let focused = false;
    function pointer(event: PointerEvent) {
      if (event.pointerType === 'touch' && event.type !== 'pointerdown') return;
      hovering = inside(event.type === 'pointerout' ? event.relatedTarget : event.target);
      setEngaged(hovering || focused);
    }
    function focus(event: FocusEvent) {
      const target = event.type === 'focusout' ? event.relatedTarget : event.target;
      focused = inside(target) && target instanceof Element && target.matches(':focus-visible');
      setEngaged(focused || hovering);
    }
    document.addEventListener('pointerover', pointer);
    document.addEventListener('pointerout', pointer);
    document.addEventListener('pointerdown', pointer);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', focus);
    return () => {
      document.removeEventListener('pointerover', pointer);
      document.removeEventListener('pointerout', pointer);
      document.removeEventListener('pointerdown', pointer);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', focus);
      setEngaged(false);
    };
  }, [enabled, root]);
  return enabled && engaged;
}

export function useHeroTreatment(
  root: RefObject<HTMLElement>, active: boolean, audience: PublicAstridAudience, settings: Settings,
) {
  const engaged = useProductIntent(root, active && (settings.restore || settings.dim));
  // Restore legibility on focus without interrupting playback or moving a
  // pressed control. The original comparison restores even the example mix.
  const product = engaged && settings.restore ? original : settings;
  const setSample = useConversationWindow()?.setSample;
  const { chat, output } = settings;
  useLayoutEffect(() => {
    if (!active || audience !== 'agent' || !setSample || (chat === 'Current' && output === 'Current')) return;
    setSample({
      ...(chat !== 'Current' && exchanges[chat]),
      ...(output !== 'Current' && { result: <HeroOutput /> }),
    });
    return () => setSample(undefined);
  }, [active, audience, chat, output, setSample]);

  useLayoutEffect(() => {
    const page = root.current;
    if (!page || !active) return;
    const tags = [
      'type-' + product.type.split(' ')[0],
      'timeline-' + product.timeline,
      !product.inspector && 'no-inspector',
      product.chrome !== 100 && 'fade-chrome',
      product.text !== 100 && 'fade-ink',
      'messages-' + product.messages.split(' ')[0],
      settings.chat !== 'Current' && 'brief',
      'bubble-' + product.bubble,
      'output-' + output,
      'background-' + settings.background,
      !settings.cards && 'no-cards',
      !settings.lines && 'no-lines',
      !settings.illustrations && 'no-art',
      settings.descriptions === 'Hidden' && 'no-description',
      settings.descriptions === 'On hover' && 'reveal',
      settings.dim && engaged && 'dim',
    ];
    page.dataset.hx = tags.filter(Boolean).join(' ');
    page.style.setProperty('--hx-ink', product.text + '%');
    page.style.setProperty('--hx-chrome', product.chrome + '%');
    return () => {
      delete page.dataset.hx;
      page.style.removeProperty('--hx-ink');
      page.style.removeProperty('--hx-chrome');
    };
  }, [root, active, product, settings, engaged, output]);
}
