/**
 * The one serve-time declaration that marks a document as opened by the person's own local
 * Astrid workspace launcher.
 *
 * The same built bundle is served both by `vite preview` on a developer's machine and by a
 * paired relay or any static host, so "am I a local workspace?" cannot be baked in at build
 * time and must not be inferred from an empty runtime origin (several hosted setups also run
 * same-origin). Instead `config/vite/vite.config.ts` — the only place that already tells the
 * launcher apart from the relay — injects this single <meta> into the served `index.html`.
 */
export const LOCAL_WORKSPACE_ENTRY_META_NAME = 'astrid-local-workspace-entry';

const CONTENT = '1';

/** Insert the witness immediately after `<head>` (or before `</head>`), leaving other markup untouched. */
export function injectLocalWorkspaceEntryWitness(html: string): string {
  const tag = `<meta name="${LOCAL_WORKSPACE_ENTRY_META_NAME}" content="${CONTENT}">`;
  if (html.includes(tag)) return html;
  const head = /<head[^>]*>/i.exec(html);
  if (head) return `${html.slice(0, head.index + head[0].length)}${tag}${html.slice(head.index + head[0].length)}`;
  const close = html.search(/<\/head>/i);
  if (close !== -1) return `${html.slice(0, close)}${tag}${html.slice(close)}`;
  return `${tag}${html}`;
}

/**
 * True only when the served document carries the launcher's serve-time witness. A relay-served
 * or statically hosted document never does, even though it is the exact same bundle.
 */
export function isLaunchedLocalWorkspace(doc?: Document): boolean {
  const target = doc ?? (typeof document === 'undefined' ? undefined : document);
  if (!target || typeof target.querySelector !== 'function') return false;
  return target.querySelector(`meta[name="${LOCAL_WORKSPACE_ENTRY_META_NAME}"][content="${CONTENT}"]`) !== null;
}
