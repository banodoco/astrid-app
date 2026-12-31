import { useLayoutEffect, useRef, useState } from 'react';
import type { PublicAstridAudience } from './publicAstridMotion';

interface Props {
  audience: PublicAstridAudience;
  phone: boolean;
  reducedMotion: boolean;
  onSwitch: (audience: PublicAstridAudience) => void;
}

// Each step selects the next row of the mask. Read the same strip
// backwards to reassemble the new words.
const pixelFrames = [
  { maskImage: 'var(--subtitle-pixels)', maskPosition: '0% 0%', opacity: 1 },
  { maskImage: 'var(--subtitle-pixels)', maskPosition: '0% 100%', opacity: .44 },
];

export function HeroSubtitle({ audience, phone, reducedMotion, onSwitch }: Props) {
  const [shown, setShown] = useState(audience);
  const intro = useRef<HTMLSpanElement>(null);
  const shared = useRef<HTMLSpanElement>(null);
  const previousLeft = useRef<number | null>(null);
  const app = shown === 'app';

  useLayoutEffect(() => {
    const line = intro.current;
    const common = shared.current;
    if (reducedMotion || !line?.animate || !common) {
      previousLeft.current = null;
      setShown(audience);
      return;
    }
    const leaving = shown !== audience;
    const from = previousLeft.current;
    if (!leaving && from === null) return;

    const players = Array.from(line.querySelectorAll<HTMLElement>('[data-pixels]'), word =>
      word.animate(pixelFrames, {
        duration: leaving ? 150 : 200,
        direction: leaving ? 'normal' : 'reverse',
        easing: 'steps(8)',
        fill: leaving ? 'forwards' : 'backwards',
      }),
    );
    if (leaving) {
      players[0].onfinish = () => {
        previousLeft.current = common.getBoundingClientRect().left;
        setShown(audience);
      };
    } else if (from !== null) {
      // Make room for the incoming letters in the first few pixels of
      // the reveal, without leaving a gap beside the shorter phrase.
      const offset = from - common.getBoundingClientRect().left;
      previousLeft.current = null;
      players.push(common.animate([{ translate: offset + 'px 0' }, { translate: '0 0' }],
        { duration: 110, easing: 'cubic-bezier(.15,.8,.25,1)' }));
    }
    return () => {
      players[0].onfinish = null;
      players.forEach(player => player.cancel());
    };
  }, [audience, shown, reducedMotion]);

  return (
    <div className={phone ? 'astrid-mobile-hero-subtitles' : undefined}>
      <p className="astrid-hero-subtitle">
        <span className="astrid-subtitle-intro" ref={intro}>
          <span className="astrid-subtitle-clause">
            A <span data-pixels="subject">{app ? 'video editor' : 'creative agent'}</span>{' '}
            <span className="astrid-subtitle-shared" ref={shared}>for open models,</span>
          </span>{' '}
          <span className="astrid-subtitle-clause" data-pixels="ending">
            {app ? 'powered by a' : 'built into a'}{' '}
            <button
              type="button"
              className="astrid-audience-phrase"
              onClick={() => onSwitch(audience === 'app' ? 'agent' : 'app')}
              aria-label={audience === 'app' ? 'Switch to Agent' : 'Switch to App'}
            ><em>{app ? 'creative agent' : 'video editor'}</em></button>.
          </span>
        </span>{' '}
        <span className="astrid-subtitle-tail">Generate and edit shots, then build and share your own tools.</span>
      </p>
    </div>
  );
}
