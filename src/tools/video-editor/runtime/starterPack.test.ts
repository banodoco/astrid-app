// @vitest-environment jsdom
// Run the panel `astrid packs new --role ui` generates, as generated, against the selected Astrid checkout
// (ASTRID_CHECKOUT): every new pack starts from it, so it stays proved from the source that generates it.
import.meta.glob('@astrid/../tests/packs/starter/*.test.{ts,tsx}', { eager: true });
