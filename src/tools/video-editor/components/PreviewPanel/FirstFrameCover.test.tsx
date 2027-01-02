// @vitest-environment jsdom
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {describe, expect, it, vi} from 'vitest';
import {FirstFrameCover} from './RemotionPreview.tsx';

describe('first frame cover', () => {
  it('keeps a pending image covered, then reveals the decoded video canvas at the current frame and disconnects', async () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const getCurrentFrame = () => 156;
    const view = render(<FirstFrameCover settling={false} getCurrentFrame={getCurrentFrame}><img src="/pending.png" alt="pending" /></FirstFrameCover>);
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(screen.getByTestId('preview-first-frame-cover')).not.toHaveClass('opacity-0');
    view.rerender(<FirstFrameCover settling={false} getCurrentFrame={getCurrentFrame}><span data-preview-decoded-frame="true" data-preview-presented-frame="155" /><canvas /></FirstFrameCover>);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.getByTestId('preview-first-frame-cover')).not.toHaveClass('opacity-0');
    view.rerender(<FirstFrameCover settling={false} getCurrentFrame={getCurrentFrame}><span data-preview-decoded-frame="true" data-preview-presented-frame="156" /><canvas /></FirstFrameCover>);
    await waitFor(() => expect(screen.getByTestId('preview-first-frame-cover')).toHaveClass('opacity-0'));
    view.unmount();
    expect(disconnect).toHaveBeenCalled();
    disconnect.mockRestore();
  });
});

it('holds over a clip that is still resolving its asset and reveals once its media is ready', async () => {
  const getCurrentFrame = () => 0;
  const view = render(
    <FirstFrameCover settling={false} getCurrentFrame={getCurrentFrame}>
      <div data-asset-pending="true" data-testid="asset-pending" />
    </FirstFrameCover>,
  );
  await new Promise(resolve => setTimeout(resolve, 60));
  expect(screen.getByTestId('preview-first-frame-cover')).not.toHaveClass('opacity-0');

  // The asset resolves: its pending surface is replaced by the media element, which has
  // not painted yet — the cover still belongs over it.
  view.rerender(
    <FirstFrameCover settling={false} getCurrentFrame={getCurrentFrame}>
      <img src="/first.png" alt="first picture" data-testid="first-picture" />
    </FirstFrameCover>,
  );
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(screen.getByTestId('preview-first-frame-cover')).not.toHaveClass('opacity-0');

  fireEvent.load(screen.getByTestId('first-picture'));
  await waitFor(() => expect(screen.getByTestId('preview-first-frame-cover')).toHaveClass('opacity-0'));
});

it('reveals the pending surface after a bounded hold when no asset URL ever arrives', async () => {
  vi.useFakeTimers();
  try {
    render(
      <FirstFrameCover settling={false} getCurrentFrame={() => 0}>
        <div data-asset-pending="true" />
      </FirstFrameCover>,
    );
    // Past the frame the decision is taken in, well inside the bounded hold.
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(screen.getByTestId('preview-first-frame-cover')).not.toHaveClass('opacity-0');

    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(screen.getByTestId('preview-first-frame-cover')).toHaveClass('opacity-0');
  } finally {
    vi.useRealTimers();
  }
});

it('keeps a video-only canvas covered until the current frame is decoded', async () => {
  const currentFrame = () => 12;
  const view = render(<FirstFrameCover settling={false} getCurrentFrame={currentFrame}><span data-preview-decoded-frame="false" /><canvas /></FirstFrameCover>);
  await new Promise(resolve => setTimeout(resolve, 60));
  expect(screen.getByTestId('preview-first-frame-cover')).not.toHaveClass('opacity-0');
  view.rerender(<FirstFrameCover settling={false} getCurrentFrame={currentFrame}><span data-preview-decoded-frame="true" data-preview-presented-frame="12" /><canvas /></FirstFrameCover>);
  await waitFor(() => expect(screen.getByTestId('preview-first-frame-cover')).toHaveClass('opacity-0'));
});
