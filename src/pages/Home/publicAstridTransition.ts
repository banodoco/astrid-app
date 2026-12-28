/** The first frame and completion are separate browser promises. A newer
 * request can cancel the capture before its first frame, even when the
 * update and the eventual cleanup still succeed. Keep other errors visible.
 */
export function finishPublicTransition(
  animation: { ready?: Promise<void>; finished: Promise<void> },
  finish: () => void,
) {
  void animation.ready?.catch((error: unknown) => {
    if (!(error instanceof DOMException && error.name === 'AbortError')) throw error;
  });
  void animation.finished.then(finish, finish);
}
