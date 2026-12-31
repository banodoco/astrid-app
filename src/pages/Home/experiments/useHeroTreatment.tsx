import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { useConversationWindow } from '../journey/ConversationWindow';
import { HeroOutput } from './HeroOutput';
import { defaultHero, exchanges, original, type Settings } from './heroSettings';
import type { PublicAstridAudience } from '../publicAstridMotion';
import './HeroTreatments.css';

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

function appearance(settings: Settings, engaged: boolean) {
  // Restore legibility on focus without interrupting playback or moving a
  // pressed control. The original comparison restores even the example mix.
  const product = engaged && settings.restore ? original : settings;
  const tags = [
    'type-' + product.type.split(' ')[0],
    'timeline-' + product.timeline,
    !product.inspector && 'no-inspector',
    product.chrome !== 100 && 'fade-chrome',
    product.text !== 100 && 'fade-ink',
    'messages-' + product.messages.split(' ')[0],
    product.messageOpacity !== 100 && 'fade-messages',
    settings.chat !== 'Current' && 'brief',
    'bubble-' + product.bubble,
    'output-' + settings.output,
    'background-' + settings.background,
    !settings.cards && 'no-cards',
    !settings.lines && 'no-lines',
    !settings.illustrations && 'no-art',
    settings.descriptions === 'Hidden' && 'no-description',
    settings.descriptions === 'On hover' && 'reveal',
    settings.dim && engaged && 'dim',
  ];
  return {
    tags: tags.filter(Boolean).join(' '),
    style: {
      '--hx-ink': product.text + '%',
      '--hx-chrome': product.chrome + '%',
      '--hx-message-ink': product.messageOpacity + '%',
    },
  };
}

// Apply the regular homepage's appearance in the very first render.
// Only the interactive panel needs to update the mix imperatively.
export const defaultAppearance = appearance(defaultHero, false);

export function DefaultHeroConversation({ active, audience }: {
  active: boolean; audience: PublicAstridAudience;
}) {
  useHeroConversation(active, audience, defaultHero);
  return null;
}

function useHeroConversation(active: boolean, audience: PublicAstridAudience, settings: Settings) {
  const { frame, setSample } = useConversationWindow() ?? {};
  const { chat, output } = settings;
  useLayoutEffect(() => {
    if (!active || !setSample) return;
    setSample(audience === 'agent' && (chat !== 'Current' || output !== 'Current') ? {
      ...(chat !== 'Current' && exchanges[chat]),
      ...(output !== 'Current' && { preview: <HeroOutput /> }),
    } : undefined);
  }, [active, audience, chat, output, setSample]);

  // The phone keeps the opening exchange inside the very same frame as
  // it docks. Wait for that trip, unless the visitor has reversed it.
  useEffect(() => {
    if (active || !setSample) return;
    if (frame?.dataset.launcher !== 'dock') {
      setSample(undefined);
      return;
    }
    let current = true;
    void Promise.allSettled(frame.getAnimations().map(move => move.finished)).then(() => {
      if (current) setSample(undefined);
    });
    return () => { current = false; };
  }, [active, frame, setSample]);
}

export function useHeroTreatment(
  root: RefObject<HTMLElement>, active: boolean, audience: PublicAstridAudience, settings: Settings,
) {
  const engaged = useProductIntent(root, active && (settings.restore || settings.dim));
  useHeroConversation(active, audience, settings);
  useLayoutEffect(() => {
    const page = root.current;
    if (!page) return;
    const { tags, style } = appearance(settings, engaged);
    page.dataset.hx = tags;
    for (const [key, value] of Object.entries(style)) page.style.setProperty(key, value);
    return () => {
      delete page.dataset.hx;
      for (const key of Object.keys(style)) page.style.removeProperty(key);
    };
  }, [root, settings, engaged]);
}
