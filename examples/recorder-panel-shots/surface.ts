/**
 * The documents surface the page handed the panel.
 *
 * The shots page publishes the one surface it mounted with, so a scenario that
 * needs a second writer — the conflict shot — writes through the same surface
 * the panel reads, exactly as another surface in the editor would.
 */
import type { FakeDocuments } from '@astrid-tests/packs/recorder/documentsFake';

let current: FakeDocuments | null = null;

/** Publish the surface the panel was mounted with. */
export function publishDocuments(documents: FakeDocuments): void {
  current = documents;
}

/** The surface the panel is reading, or a failure if the page has not mounted one. */
export function shotDocuments(): FakeDocuments {
  if (current === null) throw new Error('the shots page has not mounted a documents surface yet');
  return current;
}
