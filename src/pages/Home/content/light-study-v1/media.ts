import { FIRST_LIGHT } from './opening';
import firstLightThumbUrl from '../../light-study-assets/first-light-thumb.webp?url';
import passingShapesThumbUrl from '../../light-study-assets/passing-shapes-thumb.webp?url';
import quietFinishThumbUrl from '../../light-study-assets/quiet-finish-thumb.webp?url';

export type LightStudyAssetId = 'first-light' | 'passing-shapes' | 'quiet-finish';

// Stable public URLs work in both Vite dev and the production preview server.
// Never persist a dev-only /src/... URL in the renderer's media cache.
const mediaUrl = (id: LightStudyAssetId) => `${import.meta.env.BASE_URL}astrid/light-study/${id}.mp4`;

export const LIGHT_STUDY_MEDIA = Object.freeze({
  'first-light': Object.freeze({
    ...FIRST_LIGHT,
    thumbnailUrl: firstLightThumbUrl,
  }),
  'passing-shapes': Object.freeze({
    videoUrl: mediaUrl('passing-shapes'),
    thumbnailUrl: passingShapesThumbUrl,
    sha256: '393c57e05cf8a267ac479cf3bd870eaf45cd4b7355d565431c0266c126131763',
    duration: 12,
  }),
  'quiet-finish': Object.freeze({
    videoUrl: mediaUrl('quiet-finish'),
    thumbnailUrl: quietFinishThumbUrl,
    sha256: '6592b8a16c30098ce53443a9e76500e9d300820b76902d30f01d06acd2e17f49',
    duration: 8,
  }),
});

const BY_URL = new Set(Object.values(LIGHT_STUDY_MEDIA).map((asset) => asset.videoUrl));

/** The sole bridge from logical C01 media identities to Vite-owned public URLs. */
export function resolveLightStudyAssetUrl(assetId: LightStudyAssetId): string {
  return LIGHT_STUDY_MEDIA[assetId].videoUrl;
}

export function isResolvedLightStudyAssetUrl(value: string): boolean {
  return BY_URL.has(value);
}
