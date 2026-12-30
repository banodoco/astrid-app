import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { entryFor, readWelcomePhase, resetWelcomePhase } from './welcomeProgress';
import { LOCAL_SETUP } from '@/shared/components/RuntimeConnection/copy.ts';
import { LOCAL_WORKSPACE_ENTRY_META_NAME } from '@/app/localWorkspaceWitness.ts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { finishEditorTour } from '@/tools/video-editor/tour/runner/tourBeats';
import { registerBrowserTourFinish } from '@/tools/video-editor/tour/runner/tourBeats';
import { startEditorTour, setEditorTourBeat, getEditorTourState } from '@/shared/state/editorTourStore';
import { useEffect } from 'react';
const spies = vi.hoisted(() => ({ record: vi.fn(), connected: vi.fn() }));
vi.mock('@/tools/video-editor/tour/runner/tourRecord', () => ({ recordEditorTour: spies.record, buildEditorTourRecord: vi.fn() }));
vi.mock('./BrowserTourEditor', () => ({ BrowserTourEditor: ({onFinish, atEnd = false}: {onFinish:()=>void; atEnd?: boolean}) => {
  useEffect(() => {
    const off = registerBrowserTourFinish(onFinish);
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') finishEditorTour(); };
    window.addEventListener('keydown', onKey);
    startEditorTour();
    return () => { off(); window.removeEventListener('keydown', onKey); };
  }, [onFinish]);
  return <><h1>{atEnd ? 'Last card' : 'Welcome to Astrid'}</h1><button onClick={finishEditorTour}>Skip</button><button onClick={() => { setEditorTourBeat(3, 'feedback'); finishEditorTour(); }}>Done</button></>;
} }));
vi.mock('./WelcomeConnection', () => ({ default: ({ onBack }: { onBack?: () => void }) => { spies.connected(); return <><h1>Connect your machine</h1>{onBack && <button onClick={onBack}>Back</button>}</>; } }));
vi.mock('./WelcomeRunMode', () => ({ WelcomeRunMode: ({ onContinue, onBack, runMode, setRunMode }: { onContinue: (phase: 'connection' | 'local') => void; onBack?: () => void; runMode: 'hosted' | 'local'; setRunMode: (mode: 'hosted' | 'local') => void }) => <><h1>How do you want to run Astrid?</h1><button onClick={() => { setRunMode('hosted'); onContinue('connection'); }}>Connect</button><button onClick={() => { setRunMode('local'); onContinue('local'); }}>Local</button><button onClick={onBack}>Back</button><span>{runMode}</span></> }));
vi.mock('./WelcomeLocalSetup', () => ({ WelcomeLocalSetup: ({ onBack, onContinue, continueHref }: { onBack: () => void; onContinue?: () => void; continueHref?: string }) => <><h1>Have your agent set it up</h1><span>npm run dev:local</span>{continueHref ? <a href={continueHref}>Continue to Astrid</a> : <button onClick={onContinue}>Continue to Astrid</button>}<button onClick={onBack}>Back</button></> }));
import { WelcomeFlow } from './WelcomeFlow';
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); spies.record.mockClear(); spies.connected.mockClear();
  resetWelcomePhase();
  document.head.querySelector(`meta[name="${LOCAL_WORKSPACE_ENTRY_META_NAME}"]`)?.remove();
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh) Chrome/131.0.0.0 Safari/537.36');
  window.history.replaceState({}, '', '/tools/video-editor');
});
afterEach(() => { vi.unstubAllGlobals(); document.head.querySelector(`meta[name="${LOCAL_WORKSPACE_ENTRY_META_NAME}"]`)?.remove(); });
for (const action of ['Skip', 'Done']) it(`${action} opens the run-mode choice`, async () => {
  render(<WelcomeFlow entry="tour" />);
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('tour');
  expect(screen.getByText('Welcome to Astrid')).toBeInTheDocument();
  expect(spies.connected).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(action));
  await waitFor(() => expect(screen.getByText('How do you want to run Astrid?')).toBeInTheDocument());
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('choose');
  expect(getEditorTourState().status).toBe('idle');
  expect(spies.record).not.toHaveBeenCalled();
});

it('Escape opens the run-mode choice', async () => {
  render(<WelcomeFlow entry="tour" />);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(await screen.findByText('How do you want to run Astrid?')).toBeInTheDocument();
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('choose');
});

it('moves from the choice to local setup or connection and back', async () => {
  render(<WelcomeFlow entry="choose" />);
  fireEvent.click(screen.getByText('Local'));
  expect(await screen.findByText('Have your agent set it up')).toBeInTheDocument();
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('local');
  fireEvent.click(screen.getByText('Back'));
  expect(await screen.findByText('How do you want to run Astrid?')).toBeInTheDocument();
  expect(screen.getByText('local')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Connect'));
  expect(await screen.findByText('Connect your machine')).toBeInTheDocument();
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('connection');
  expect(screen.queryByRole('main', { name: 'Set up Astrid' })).not.toBeInTheDocument();
});

it('returns from connection to the saved hosting choice', async () => {
  render(<WelcomeFlow entry="choose" />);
  fireEvent.click(screen.getByText('Connect'));
  expect(await screen.findByText('Connect your machine')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Back'));
  expect(await screen.findByText('How do you want to run Astrid?')).toBeInTheDocument();
  expect(screen.getByText('hosted')).toBeInTheDocument();
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('choose');
});

it('hands a hosted Continue on local setup to the local editor instead of the hosted connection', async () => {
  render(<WelcomeFlow entry="choose" />);
  fireEvent.click(screen.getByText('Local'));
  const link = await screen.findByRole('link', { name: 'Continue to Astrid' });
  expect(link).toHaveAttribute('href', LOCAL_SETUP.openUrl);
  fireEvent.click(link);
  expect(screen.getByText('Have your agent set it up')).toBeInTheDocument();
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('local');
  expect(spies.connected).not.toHaveBeenCalled();
});

it('returns from the choice to the last card of the tour, not its welcome', async () => {
  render(<WelcomeFlow entry="choose" />);
  fireEvent.click(screen.getByText('Back'));
  expect(await screen.findByText('Last card')).toBeInTheDocument();
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('tour');
});

it('returns from local setup with local selected, including after loading that phase directly', async () => {
  render(<WelcomeFlow entry="local" />);
  expect(await screen.findByText('Have your agent set it up')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Back'));
  expect(await screen.findByText('How do you want to run Astrid?')).toBeInTheDocument();
  expect(screen.getByText('local')).toBeInTheDocument();
});

it('keeps a saved local setup when an installer connection handoff arrives', async () => {
  localStorage.setItem('astrid:welcome-v1', 'local');
  window.history.replaceState({}, '', '/tools/video-editor?connect=1');
  render(<WelcomeFlow entry={entryFor(new URL(window.location.href), readWelcomePhase())} />);
  expect(await screen.findByText('Have your agent set it up')).toBeInTheDocument();
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('local');
  expect(spies.connected).not.toHaveBeenCalled();
});

it('keeps local mode through a reload and an installer connection handoff', async () => {
  const first = render(<WelcomeFlow entry="choose" />);
  fireEvent.click(screen.getByText('Local'));
  expect(await screen.findByText('Have your agent set it up')).toBeInTheDocument();
  expect(localStorage.getItem('astrid:welcome-run-mode-v1')).toBe('local');
  window.history.replaceState({}, '', '/tools/video-editor?connect=1');
  first.unmount();
  render(<WelcomeFlow entry={entryFor(new URL(window.location.href), readWelcomePhase())} />);
  expect(await screen.findByText('Have your agent set it up')).toBeInTheDocument();
  expect(screen.getByText('npm run dev:local')).toBeInTheDocument();
  expect(spies.connected).not.toHaveBeenCalled();
});

it('does not let a stale onboarding tab overwrite completed setup', () => {
  localStorage.setItem('astrid:welcome-v1', 'complete');
  render(<WelcomeFlow entry="choose" />);
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('complete');
});

it('keeps setup complete while a stale onboarding tab keeps being used after another tab finished', async () => {
  render(<WelcomeFlow entry="choose" />);
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('choose');
  localStorage.setItem('astrid:welcome-v1', 'complete'); // another tab finishes
  for (const [button, next] of [['Local', 'Have your agent set it up'], ['Back', 'How do you want to run Astrid?'], ['Connect', 'Connect your machine'], ['Back', 'How do you want to run Astrid?'], ['Back', 'Last card'], ['Done', 'How do you want to run Astrid?']]) {
    fireEvent.click(screen.getByText(button));
    expect(await screen.findByText(next)).toBeInTheDocument();
    expect(localStorage.getItem('astrid:welcome-v1')).toBe('complete');
  }
});

it.each(['tour', 'choose', 'local', 'complete', null])('a launched local workspace shows only the connection, with no Back, over a stored %s phase and local run mode', async phase => {
  document.head.insertAdjacentHTML('beforeend', `<meta name="${LOCAL_WORKSPACE_ENTRY_META_NAME}" content="1">`);
  if (phase) localStorage.setItem('astrid:welcome-v1', phase);
  localStorage.setItem('astrid:welcome-run-mode-v1', 'local');
  render(<WelcomeFlow entry="connection" localBuild />);
  expect(await screen.findByText('Connect your machine')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
  expect(screen.queryByText('Have your agent set it up')).not.toBeInTheDocument();
  expect(localStorage.getItem('astrid:welcome-v1')).toBe(phase);
});

it('a local editor goes from the tour to local setup before connection', async () => {
  render(<WelcomeFlow entry="tour" localBuild />);
  fireEvent.click(screen.getByText('Done'));
  expect(await screen.findByText('Have your agent set it up')).toBeInTheDocument();
  expect(screen.getByText('npm run dev:local')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Continue to Astrid' }));
  expect(await screen.findByText('Connect your machine')).toBeInTheDocument();
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('connection');
  // Back returns to local setup, where the person came from, never to the skipped run-mode choice.
  fireEvent.click(screen.getByText('Back'));
  expect(await screen.findByText('Have your agent set it up')).toBeInTheDocument();
  // And from local setup to the tour's last card, not its welcome.
  fireEvent.click(screen.getByText('Back'));
  expect(await screen.findByText('Last card')).toBeInTheDocument();
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('tour');
});

function usePhone() {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('iPhone');
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
}

for (const action of ['Done', 'Skip']) it(`on a phone ${action} goes straight to connection (the phone card), never setup or the run-mode choice`, async () => {
  usePhone();
  render(<WelcomeFlow entry="tour" />);
  fireEvent.click(screen.getByText(action));
  expect(await screen.findByText('Connect your machine')).toBeInTheDocument();
  expect(screen.queryByRole('main', { name: 'Set up Astrid' })).not.toBeInTheDocument();
  expect(screen.queryByText('How do you want to run Astrid?')).not.toBeInTheDocument();
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('connection');
  fireEvent.click(screen.getByText('Back'));
  expect(await screen.findByText('Last card')).toBeInTheDocument();
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('tour');
});

it.each(['choose', 'local'] as const)('a phone with a stale %s record resumes at connection', async phase => {
  usePhone();
  localStorage.setItem('astrid:welcome-v1', phase);
  render(<WelcomeFlow entry={phase} />);
  expect(await screen.findByText('Connect your machine')).toBeInTheDocument();
  expect(localStorage.getItem('astrid:welcome-v1')).toBe('connection');
});
