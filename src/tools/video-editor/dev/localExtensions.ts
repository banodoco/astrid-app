/**
 * Pack-authored editor extensions admitted by Astrid's generated catalog.
 *
 * `VideoEditorPage` admits only reviewed extensions before activating
 * these entries in production. Both builds honor the Extension Manager's
 * built-in disabled-ID store. Host-only smoke checks remain separate from this catalog.
 */
import type { AstridExtension } from '@astrid/editor-sdk';
import { ASTRID_EDITOR_EXTENSION_CATALOG, ASTRID_EDITOR_EXTENSIONS } from '@astrid/packs/rendering/editor/catalog';

export const devLocalExtensions: AstridExtension[] = [...ASTRID_EDITOR_EXTENSIONS];

/** The pack the host itself ships; its extensions are not removable with the inventory. */
export const HOST_CORE_PACK_ID = 'rendering';

/**
 * Pack provenance of the bundled extensions that belong to an installable addon pack (extension ID → pack ID).
 * The editor admits these only while the Runtime's installed inventory lists the pack.
 */
export const devLocalAddonPacks: ReadonlyMap<string, string> = new Map(
  ASTRID_EDITOR_EXTENSION_CATALOG
    .filter(({ packId }) => packId !== HOST_CORE_PACK_ID)
    .map(({ packId, extension }) => [extension.manifest.id as string, packId]),
);
