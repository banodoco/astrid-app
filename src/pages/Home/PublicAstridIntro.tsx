import { memo, type RefObject } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { HeroSubtitle } from './PublicAstridHeroSubtitle';
import { PixelDownIcon } from './PublicAstridPixelIcons';
import { PublicAstridHeroCta } from './PublicAstridHeroCta';
import { PublicAstridSocialLinks } from './PublicAstridSocialLinks';
import { GENERATE, useJourney } from './journey/JourneyContext';
import { chapterIds } from './journey/journeyMotion';
import type { PublicAstridAudience } from './publicAstridMotion';
import type { PublicAstridEnvironment } from './publicAstridLifecycle';
import { VISION_PATH } from './publicAstridLinks';
import { useInPageLink } from './useInPageLink';
import { preloadPublicVisionContent, usePublishedVersion } from './publicVisionContent';

const AUDIENCE_CHOICES = [
  { audience: 'app', label: 'App' },
  { audience: 'agent', label: 'Agent' },
] as const;

const minkImages = {
  profile: '/astrid-mink-provisional.webp',
  facing: '/astrid-mink-front.png',
  focus: '/astrid-mink-focus.png',
};

export type MinkPose = keyof typeof minkImages;

function DiscoverLink() {
  const { active, goToChapter } = useJourney();
  const discoverLink = useInPageLink(active && goToChapter ? keyboard => goToChapter(GENERATE, keyboard) : undefined);
  return (
    <a className="j-discover" href={'#' + chapterIds[0]} {...discoverLink}>
      Scroll to explore <PixelDownIcon />
    </a>
  );
}

interface IntroProps {
  heroCopyRef: RefObject<HTMLDivElement>;
  minkPose: MinkPose;
  playSkyDay: () => void;
  currentAudience: PublicAstridAudience;
  onSwitch: (audience: PublicAstridAudience) => void;
  active: boolean;
  onOpenVision?: () => void;
  environment: PublicAstridEnvironment;
}

// Keep the opening copy out of the editor's readiness updates. The badge
// subscribes here so a new release also leaves the editor alone.
export const PublicAstridIntro = memo(function PublicAstridIntro({
  heroCopyRef, minkPose, playSkyDay, currentAudience, onSwitch, active, onOpenVision, environment,
}: IntroProps) {
  const visionLink = useInPageLink(onOpenVision);
  const version = usePublishedVersion();
  const minkSrc = minkImages[minkPose];
  return (
    <div className="j-intro">
      <div className="astrid-hero-copy" ref={heroCopyRef}>
        <div className="astrid-brand">
          <button
            type="button"
            className="astrid-brand-mink-button"
            aria-label="Watch a day go by"
            data-pose={minkPose}
            onClick={playSkyDay}
          >
            {minkPose === 'focus' && <span className="astrid-brand-mink-psychic" aria-hidden="true" />}
            <span className="astrid-brand-mink-frame">
              <img className="astrid-brand-mink" src={minkSrc} alt="" />
              {minkPose === 'profile' && <img className="astrid-brand-mink astrid-brand-mink-glint" src="/astrid-mink-glint.png" alt="" />}
            </span>
          </button>
          <span className="astrid-brand-name">Astrid</span>
          <span className="astrid-visually-hidden">Version {version}</span>
          <span className="astrid-beta-anchor">
            <a className="astrid-beta" href={VISION_PATH} aria-label="Vision"
              onFocus={preloadPublicVisionContent} onPointerEnter={preloadPublicVisionContent} {...visionLink}>
              <span className="astrid-beta-tag" aria-hidden="true">{version}</span>
              <span className="astrid-beta-link">
                <span className="astrid-beta-link-text">Vision</span>
                <ArrowUpRight size={10} strokeWidth={2.2} aria-hidden="true" />
              </span>
            </a>
          </span>
        </div>
        <div className="j-sheet">
          <nav className="astrid-audience-switch" aria-label="Explore Astrid">
            {AUDIENCE_CHOICES.map(({ audience, label }) => (
              <button
                key={audience}
                type="button"
                data-audience={audience}
                aria-label={label}
                aria-pressed={currentAudience === audience}
                onClick={() => onSwitch(audience)}
              >
                {label}
              </button>
            ))}
          </nav>
          <h1 id="astrid-hero-title">Push local AI to its <span className="astrid-hero-emphasis">creative limits.</span></h1>
          <div className="astrid-hero-detail">
            <HeroSubtitle audience={currentAudience} phone={environment.phone} reducedMotion={environment.reducedMotion} onSwitch={onSwitch} />
            <div className="astrid-hero-actions">
              {/* Opening a background tab should resume the editor without replaying the button entrance. */}
              <PublicAstridHeroCta active={active} />
              <DiscoverLink />
            </div>
          </div>
        </div>
        <div className="astrid-hero-note">
          <PublicAstridSocialLinks />
        </div>
      </div>
    </div>
  );
});
