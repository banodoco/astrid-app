import { lazy, Suspense } from 'react';
import { withLocalPreloadRecovery } from '@/shared/runtime/preloadRecovery';

function Paragraph({ children }: { children: string }) {
  return <p>{children}</p>;
}

// Keep the text readable, including offline, if the formatter isn't available.
// React escapes text in both the temporary and permanent fallback.
const Markdown = lazy<typeof Paragraph>(() => withLocalPreloadRecovery(() => import('react-markdown'))
  .catch(() => ({ default: Paragraph })));

export function VisionMarkdown({ children }: { children: string }) {
  // Only a single, unformatted paragraph. Lists, links, entities, newlines
  // and any potential Markdown syntax go through the full parser.
  const text = <Paragraph>{children}</Paragraph>;
  if (/^[A-Za-z][A-Za-z0-9 ,.'’!?"():;/$–—-]*$/.test(children)) return text;
  return <Suspense fallback={text}><Markdown>{children}</Markdown></Suspense>;
}
