import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installCommand, localSetupInstructions, localSetupSteps, LOCAL_SETUP, PINOKIO_INSTALL_COPY } from '@/shared/components/RuntimeConnection/copy.ts';
import { WelcomeLocalSetup } from './WelcomeLocalSetup.tsx';

beforeEach(() => {
  cleanup();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('local setup card', () => {
  it('copies instructions and shows copied feedback', async () => {
    render(<WelcomeLocalSetup onBack={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy instructions for your agent' }));
    expect(await screen.findByRole('button', { name: 'Copied. Paste them into your agent.' })).toBeInTheDocument();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(localSetupInstructions());
  });

  it('offers the agent instructions only as a copy, with the do-it-yourself steps visible', () => {
    render(<WelcomeLocalSetup onBack={vi.fn()} />);
    expect(Array.from(document.querySelectorAll('pre')).some(pre => pre.textContent === localSetupInstructions())).toBe(false);
    expect(screen.queryByRole('button', { name: 'Show the instructions' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy instructions for your agent' })).toBeInTheDocument();
    expect(screen.getAllByText('Run it yourself')).toHaveLength(2);
  });

  it('shows four ordered macOS/Linux local-editor steps; the installer command stays in the shared setup block', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Macintosh');
    render(<WelcomeLocalSetup onBack={vi.fn()} />);

    const list = screen.getByRole('list');
    expect(list.tagName).toBe('OL');
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('Install Git and Node.js 20');
    expect(localSetupSteps().map(step => step.command).filter(Boolean)).toEqual([
      [LOCAL_SETUP.cloneCommand, LOCAL_SETUP.changeDirectoryCommand, LOCAL_SETUP.installDependenciesCommand].join('\n'),
      LOCAL_SETUP.startCommand,
      LOCAL_SETUP.openUrl,
    ]);
    expect(list.querySelectorAll('pre code')).toHaveLength(3);
    expect(within(list).getAllByRole('listitem')[3]).toHaveTextContent('Open this address in your browser. The editor opens with your project.');
    expect(within(list).getAllByRole('listitem')[3].querySelectorAll('pre code')).toHaveLength(1);
    expect(within(list).getAllByRole('listitem')[3].querySelector('pre code')?.textContent).toBe(LOCAL_SETUP.openUrl);
    expect(screen.queryByRole('link', { name: LOCAL_SETUP.openUrl })).not.toBeInTheDocument();
    expect(screen.queryByText(/step 4 command/i)).not.toBeInTheDocument();
    expect(localSetupInstructions()).not.toMatch(/confirm it shows Connected|says Connected/i);
    expect(screen.queryByText('If pasting gives nothing, select the command and press Ctrl+C.')).not.toBeInTheDocument();
  });

  it('shows the quiet Pinokio link after the local setup steps on desktop Chromium only', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36');
    const { container } = render(<WelcomeLocalSetup onBack={vi.fn()} />);

    const list = screen.getByRole('list');
    const link = screen.getByRole('link', { name: PINOKIO_INSTALL_COPY.fullyLocalLabel });
    expect(link).toHaveAttribute('href', PINOKIO_INSTALL_COPY.installUrl);
    expect(link).toHaveClass('underline', 'underline-offset-4', 'hover:text-foreground');
    expect(list.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(link.compareDocumentPosition(screen.getByText(/Ctrl\+C stops it/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector('button[aria-label*="Pinokio"]')).toBeNull();
  });

  it('hides the Pinokio link on mobile and unsupported browsers', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh) Firefox/131.0');
    const view = render(<WelcomeLocalSetup onBack={vi.fn()} />);
    expect(screen.queryByRole('link', { name: PINOKIO_INSTALL_COPY.fullyLocalLabel })).not.toBeInTheDocument();

    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('iPhone');
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15');
    view.rerender(<WelcomeLocalSetup onBack={vi.fn()} />);
    expect(screen.queryByRole('link', { name: PINOKIO_INSTALL_COPY.fullyLocalLabel })).not.toBeInTheDocument();
  });

  it('copies each command row exactly, including the three-line editor setup block', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Macintosh');
    render(<WelcomeLocalSetup onBack={vi.fn()} />);

    const labels = [
      'Copy command',
      'Copy the editor setup commands',
      'Copy the start command',
      'Copy the address',
    ];
    const commands = [
      installCommand('install'),
      [LOCAL_SETUP.cloneCommand, LOCAL_SETUP.changeDirectoryCommand, LOCAL_SETUP.installDependenciesCommand].join('\n'),
      LOCAL_SETUP.startCommand,
      LOCAL_SETUP.openUrl,
    ];

    for (let index = 0; index < labels.length; index += 1) {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: labels[index] }));
        await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(index + 1));
      });
      expect(navigator.clipboard.writeText).toHaveBeenNthCalledWith(index + 1, commands[index]);
    }
  });

  it('shows the PowerShell installer command and paste hint only on Windows', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows');
    render(<WelcomeLocalSetup onBack={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Copy command' })).toBeInTheDocument();
    expect(screen.getByText(installCommand('install'))).toBeInTheDocument();
    expect(screen.getByText('If pasting gives nothing, select the command and press Ctrl+C.')).toBeInTheDocument();
  });

  it('calls onBack', () => {
    const onBack = vi.fn();
    render(<WelcomeLocalSetup onBack={onBack} />);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('continues either by a native new-tab link or in place, never both', () => {
    const view = render(<WelcomeLocalSetup onBack={vi.fn()} continueHref={LOCAL_SETUP.openUrl} />);
    const link = screen.getByRole('link', { name: 'Continue' });
    expect(link).toHaveAttribute('href', LOCAL_SETUP.openUrl);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();

    const onContinue = vi.fn();
    view.rerender(<WelcomeLocalSetup onBack={vi.fn()} onContinue={onContinue} />);
    expect(screen.queryByRole('link', { name: 'Continue' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it('offers the local editor in a new tab', () => {
    render(<WelcomeLocalSetup onBack={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'Open my local editor' })).toHaveAttribute('href', LOCAL_SETUP.openUrl);
    expect(screen.getByRole('link', { name: 'Open my local editor' })).toHaveAttribute('target', '_blank');
  });
});
