// Integer-grid silhouettes: shared ink, no raster assets or remote icons.
const SIGILS: Record<string, string> = {
  '0.0': 'M7 11h2v3H7z M6 13h4v1H6z M8 6h1v5H8z M5 4h3v2H5z M3 3h2v2H3z M9 5h3v2H9z M12 3h2v2h-2z',
  '0.1': 'M2 12h12v2H2z M3 8h4v3H3z M8 8h5v3H8z M5 4h6v3H5z',
  '0.2': 'M8 1h4v2h-2v3H8v2h5v2h-2v2H9v2H7v1H5v-2h1v-3H3V8h2V5h2V3h1z',
  '0.3': 'M2 3h5v5H2z M9 3h5v5H9z M2 10h5v5H2z M9 10h2v2h3v3h-5z M7 5h2v1H7z M4 8h1v2H4z',
  '0.4': 'M5 3h6v1h2v2h2v6h-4v-1h3V7h-2V5h-2V4H6v2H4v2H2v3h3v1H1V7h2V5h2z M7 9h2v5H7z M5 10h2V8h2v2h2v1H5z',
  '0.5': 'M1 3h14v11H1z M2 4v9h12V4z M10 5h2v2h-2z M3 12v-2h2V8h2v2h2v2z M9 12v-2h1V9h2v1h1v2z',
  '0.6': 'M3 2h3v1h1v4H2V3h1z M11 2h2v2h1v3H9V5h1V4h1z M5 10h6v5H5z M6 11v3h4v-3z',
  '0.7': 'M1 2h5v5H1z M2 3v3h3V3z M10 2h5v5h-5z M11 3v3h3V3z M6 4h4v1H6z M3 7h1v3h4v2H7v-1H3z M12 7h1v4H9v-1h3z M6 11h5v4H6z M7 12v2h3v-2z',
  '0.8': 'M2 3h7v4H2z M7 7h2v2H7z M9 9h2v2H9z M11 11h2v2h-2z M13 13h2v2h-2z M1 12h7v2H1z M3 10h4v1H3z',
  '0.9': 'M1 3h5v5H1z M2 4v3h3V4z M10 9h5v5h-5z M11 10v3h3v-3z M6 5h5v1H6z M10 3h1v1h2v3h-2v1h-1V6H8V5h2z M10 11H5v-1h5z M5 9H4v1H2v3h2v1h1v-2h2v-1H5z',
  '1.0': 'M7 1h2v3H7z M7 12h2v3H7z M1 7h3v2H1z M12 7h3v2h-3z M3 3h2v2H3z M11 3h2v2h-2z M3 11h2v2H3z M11 11h2v2h-2z M6 5h4v1h1v4h-1v1H6v-1H5V6h1z M7 7v2h2V7z',
};

// Alternate pixel poses: each stays on the integer grid and returns to rest.
const SIGIL_POSES: Record<string, string> = {
  // A sprout unfurls.
  '0.0': 'M7 11h2v3H7z M6 13h4v1H6z M8 5h1v6H8z M5 3h3v2H5z M3 1h2v2H3z M9 4h3v2H9z M12 2h2v2h-2z',
  // The foundation's upper brick settles into place.
  '0.1': 'M2 12h12v2H2z M3 8h4v3H3z M8 8h5v3H8z M5 2h6v3H5z M7 6h2v1H7z',
  // A little flash travels through the bolt.
  '0.2': 'M8 1h4v2h-2v3H8v2h5v2h-2v2H9v2H7v1H5v-2h1v-3H3V8h2V5h2V3h1z M1 2h2v2H1z M13 12h2v2h-2z',
  // One extension block shifts outward and reconnects.
  '0.3': 'M2 3h5v5H2z M9 2h5v5H9z M2 10h5v5H2z M10 10h2v2h3v3h-5z M7 5h2v1H7z M4 8h1v2H4z',
  // The upload arrow rises into the cloud.
  '0.4': 'M5 3h6v1h2v2h2v6h-4v-1h3V7h-2V5h-2V4H6v2H4v2H2v3h3v1H1V7h2V5h2z M7 7h2v5H7z M5 8h2V6h2v2h2v1H5z',
  // A different image frame: the sun shifts and the landscape changes.
  '0.5': 'M1 3h14v11H1z M2 4v9h12V4z M4 5h2v2H4z M3 12v-2h3V8h2v2h2v2z M10 12V9h2v3z',
  // Three creative primitives change places.
  '0.6': 'M6 2h5v5H6z M2 9h3v1h1v4H1v-4h1z M11 9h2v2h1v3H9v-2h1v-1h1z',
  // A signal crosses the connected workspace.
  '0.7': 'M1 2h5v5H1z M2 3v3h3V3z M10 2h5v5h-5z M11 3v3h3V3z M6 4h4v1H6z M3 7h1v3h4v2H7v-1H3z M12 7h1v4H9v-1h3z M6 11h5v4H6z M7 12v2h3v-2z M7 7h2v2H7z',
  // A little tool head makes a building stroke.
  '0.8': 'M7 2h4v7H7z M5 7h2v2H5z M3 9h2v2H3z M1 11h2v2H1z M9 13h6v2H9z M10 11h4v1h-4z',
  // The sharing arrows move in opposite directions.
  '0.9': 'M1 3h5v5H1z M2 4v3h3V4z M10 9h5v5h-5z M11 10v3h3v-3z M6 5h6v1H6z M11 3h1v1h2v3h-2v1h-1V6H9V5h2z M10 11H4v-1h6z M4 9H3v1H1v3h2v1h1v-2h2v-1H4z',
  // The ecosystem's rays rotate a quarter step around its centre.
  '1.0': 'M6 1h1v3H6z M9 12h1v3H9z M1 9h3v1H1z M12 6h3v1h-3z M2 4h2v2H2z M10 2h2v2h-2z M4 12h2v2H4z M12 10h2v2h-2z M6 5h4v1h1v4h-1v1H6v-1H5V6h1z M7 7v2h2V7z',
};

export function VisionRoadmapSigil({ version }: { version: string }) {
  return <svg className="astrid-roadmap-sigil" data-version={version} viewBox="0 0 16 16" aria-hidden="true"
    focusable="false" shapeRendering="crispEdges">
    <path className="astrid-roadmap-sigil-rest" d={SIGILS[version] ?? SIGILS['1.0']} fill="currentColor" fillRule="evenodd" />
    <path className="astrid-roadmap-sigil-pose" d={SIGIL_POSES[version] ?? SIGIL_POSES['1.0']} fill="currentColor" fillRule="evenodd" />
  </svg>;
}
