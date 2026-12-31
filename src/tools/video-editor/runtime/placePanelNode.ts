/**
 * placePanelNode — the single DOM movement primitive for panel hosts (Plan 24
 * `RS1.18`).
 *
 * Extension panels (`ExtensionPanelHost`) and registry panels
 * (`panelSlotRegistry`) move a persistent host node between layout slots the
 * same way. They must share one implementation: a second copy drifts as the
 * lifecycle rules change, and a panel moved by the wrong one can lose its
 * connected-move guarantee.
 *
 * `Element.moveBefore` (Chromium) keeps iframes, focus and scroll running;
 * elsewhere `appendChild` detaches and reattaches, so an iframe reloads once.
 * React state is unaffected either way because the node is only a portal
 * container.
 */

type MoveBeforeParent = Node & { moveBefore?: (node: Node, child: Node | null) => void };

export function placePanelNode(node: Node, parent: Node): void {
  if (node.parentNode === parent && node === parent.lastChild) return;
  const target = parent as MoveBeforeParent;
  if (typeof target.moveBefore === 'function' && node.isConnected && parent.isConnected) {
    try {
      target.moveBefore(node, null);
      return;
    } catch {
      // Cross-document or disconnected moves throw; fall through to a plain move.
    }
  }
  parent.appendChild(node);
}
