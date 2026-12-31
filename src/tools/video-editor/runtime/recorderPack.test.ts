// @vitest-environment jsdom
// Run the Recorder pack's own tests against the selected Astrid source checkout
// (ASTRID_CHECKOUT): the pack keeps its tests beside the pack, and this
// repository has the only JavaScript runner. Adding a test file to the pack is
// the only change needed here.
import.meta.glob('@astrid/../tests/packs/recorder/*.test.{ts,tsx}', { eager: true });
// The panel `packs new --role ui` generates, run as generated: every new pack starts from it.
import.meta.glob('@astrid/../tests/packs/starter/*.test.{ts,tsx}', { eager: true });
