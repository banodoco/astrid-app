import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MinkCircle } from './MinkCircle';

describe('home circle loading mark', () => {
  it('uses the inline still for the film loader and stops spinning it on reduced motion', () => {
    const { container, rerender } = render(<MinkCircle reducedMotion={false} size={44} />);
    const image = container.querySelector('img')!;
    expect(image.src).toContain('astrid-minks-still.png');
    expect(image).toHaveAttribute('data-spin', 'true');
    rerender(<MinkCircle reducedMotion size={44} />);
    expect(image.src).toContain('astrid-minks-still.png');
    expect(image).not.toHaveAttribute('data-spin');
  });

  it('switches to an actual static image when motion preference changes', () => {
    const { container, rerender } = render(<MinkCircle reducedMotion={false} />);
    const image = container.querySelector('img')!;
    expect(image.src).toContain('astrid-minks-loop.webp');
    expect(image).toHaveAttribute('aria-hidden', 'true');
    expect(image).toHaveAttribute('width', '96');
    rerender(<MinkCircle reducedMotion />);
    expect(image.src).toContain('astrid-minks-still.png');
    rerender(<MinkCircle reducedMotion={false} />);
    expect(image.src).toContain('astrid-minks-loop.webp');
  });
});
