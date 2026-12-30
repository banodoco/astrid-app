// @vitest-environment jsdom
import { cloneElement } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAppEventListener } from '@/shared/lib/typedEvents.ts';
import { ASTRID_STATUS_COPY } from '@/shared/components/SettingsModal/sections/astridStatusCopy.ts';
import { INSTALLER_UPDATE_REASON_MESSAGES } from '@/integrations/runtime/installerUpdateReasons.ts';
import renderedManifest from '@/shared/lib/updates/__fixtures__/rendered-install-manifest.json';

const { readStatusMock, hostedCheckMock, localCheckMock } = vi.hoisted(() => ({ readStatusMock: vi.fn(), hostedCheckMock: vi.fn(), localCheckMock: vi.fn() }));
vi.mock('@/integrations/runtime/client.ts', () => ({ AstridRuntimeClient: class { readInstallerUpdateHealth = async () => (await readStatusMock()).health; } }));
vi.mock('@/integrations/runtime/connection.ts', () => ({ runtimeOrigin: () => 'https://astrid.test', runtimeApiBase: () => 'https://astrid.test/api/runtime' }));
vi.mock('@/shared/lib/updates/updateStatus.ts', () => ({ checkHostedUpdate: hostedCheckMock, checkLocalUpdate: localCheckMock }));
vi.mock('./AppBuildProvider.tsx', () => ({ usePageStale: () => false }));

import { QuietUpdateNotice } from './QuietUpdateNotice.tsx';

describe('quiet Update available notice', () => {
  it('uses the shared resolver once per page load and routes its action to Settings Updates', async () => {
    readStatusMock.mockResolvedValue({ health: { status: 'ok', release: 3 } });
    hostedCheckMock.mockResolvedValue({
      release: 3, app: 'app-a', servedRelease: 4, servedApp: 'app-b', behind: true,
      resolution: { installedRelease: 3, servedRelease: 4, releaseBehind: true },
    });
    const onOpen = vi.fn();
    function Capture({ id }: { id: string }) {
      useAppEventListener('openSettings', onOpen);
      return <QuietUpdateNotice key={id} connection={{ isConnected: true, managedByPinokio: false } as never} />;
    }
    window.history.replaceState({}, '', '/tools/video-editor#edit');
    const view = render(<Capture id="first" />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(readStatusMock).toHaveBeenCalledOnce();
    expect(hostedCheckMock).toHaveBeenCalledOnce();
    expect(screen.getByTestId('quiet-update-notice')).toHaveTextContent('Update available: an earlier version');
    fireEvent.click(screen.getByRole('button', { name: 'See updates' }));
    expect(onOpen).toHaveBeenCalledWith({ tab: 'updates' });
    expect(window.location.search).toContain('settings=updates');
    expect(window.location.hash).toBe('#edit');
    await act(async () => { view.rerender(<Capture id="remounted" />); });
    expect(readStatusMock).toHaveBeenCalledOnce();
  });

  it('shows the rendered manifest version on the notice', async () => {
    const served = renderedManifest;
    readStatusMock.mockResolvedValue({ health: { status: 'ok', release: 15 } });
    hostedCheckMock.mockResolvedValue({
      release: 15, app: 'installed', servedRelease: served.release, servedApp: served.app.sha, behind: true,
      version: served.version, versions: served.versions,
      resolution: { installedRelease: 15, servedRelease: served.release, releaseBehind: true },
    });
    vi.resetModules();
    const { QuietUpdateNotice: VersionNotice } = await import('./QuietUpdateNotice.tsx');
    render(<VersionNotice connection={{ isConnected: true, managedByPinokio: false } as never} />);
    expect(await screen.findByTestId('quiet-update-notice')).toHaveTextContent('Update available: Astrid 0.1.0');
  });

  it('offers a Pinokio Astrid only Pinokio\u2019s Update in the bottom-left notice', async () => {
    readStatusMock.mockResolvedValue({ health: { status: 'ok', release: 3, identity: { managed_by: 'pinokio', release: 3 } } });
    hostedCheckMock.mockResolvedValue({
      release: 3, app: 'app-a', servedRelease: 5, servedApp: 'app-b', behind: true, managedBy: 'pinokio',
      resolution: { installedRelease: 3, servedRelease: 5, requiredRelease: 4, requiredReason: 'security fix', releaseBehind: true },
    });
    // The status is read once per page load, so this page load starts from a fresh module.
    vi.resetModules();
    const { QuietUpdateNotice: PinokioPageNotice } = await import('./QuietUpdateNotice.tsx');
    render(<PinokioPageNotice connection={{ isConnected: true, managedByPinokio: true } as never} />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const notice = await screen.findByTestId('quiet-update-notice');

    expect(notice).toHaveTextContent('This update is required: security fix');
    // The required card is collapsed: open it, so the absence checks below look at the actions it would show.
    fireEvent.click(within(notice).getByText('Show how'));
    expect(within(notice).getByTestId('required-update-reason')).toHaveAttribute('open');
    expect(within(notice).getByText('Update in Pinokio')).toBeVisible();
    expect(notice).toHaveTextContent('Update in Pinokio');
    expect(notice.querySelector('code')).toBeNull();
    for (const name of ['Copy instructions for your agent', 'Copy for your agent', 'Copy command', 'See updates', 'Update now']) {
      // hidden: true also finds buttons that are present but not shown, so a hidden action still fails this.
      expect(screen.queryByRole('button', { name, hidden: true })).not.toBeInTheDocument();
    }
    expect(notice.textContent).not.toContain('Run it yourself');
  });

  it('keeps a required update to one line, with its reason and actions behind Show how', async () => {
    const reason = 'This update fixes problems that could keep a rented machine billing after a job, or lose a finished result.';
    readStatusMock.mockResolvedValue({ health: { status: 'ok', release: 12 } });
    hostedCheckMock.mockResolvedValue({
      release: 12, app: 'app-a', servedRelease: 13, servedApp: 'app-b', behind: true,
      resolution: { installedRelease: 12, servedRelease: 13, requiredRelease: 13, requiredReason: reason, releaseBehind: true },
    });
    vi.resetModules();
    const { QuietUpdateNotice: RequiredPageNotice } = await import('./QuietUpdateNotice.tsx');
    render(<RequiredPageNotice connection={{ isConnected: true, managedByPinokio: false } as never} />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const notice = await screen.findByTestId('quiet-update-notice');

    // Compact: only the summary line (title, Required, Show how) is visible; the reason and every action are collapsed.
    const disclosure = within(notice).getByTestId('required-update-reason');
    expect(disclosure.tagName).toBe('DETAILS');
    expect(disclosure).not.toHaveAttribute('open');
    const summary = disclosure.querySelector('summary')!;
    expect(notice.children).toHaveLength(1);
    expect(summary).toHaveTextContent('Update Astrid Required Show how');
    for (const text of ['Update Astrid', 'Required', 'Show how']) {
      const element = within(notice).getByText(text);
      expect(element).toBeVisible();
      expect(element.closest('summary')).toBe(summary);
    }
    const reasonLine = within(notice).getByText(`This update is required: ${reason}`);
    const collapsed = ['Copy instructions for your agent', 'Run it yourself', 'Details'].map((text) => within(notice).getByText(text));
    expect(reasonLine).not.toBeVisible();
    for (const element of collapsed) expect(element).not.toBeVisible();
    // A hidden-inclusive query still finds a collapsed action, so the Pinokio absence checks can't pass vacuously.
    expect(within(notice).getByRole('button', { name: 'Copy instructions for your agent', hidden: true })).toBeInTheDocument();
    // Open, the card is capped and scrolls rather than growing over most of the editor.
    expect(notice).toHaveClass('max-h-[min(60vh,32rem)]', 'overflow-y-auto');

    // Reachable: one click reveals the reason and the unchanged actions.
    fireEvent.click(summary);
    expect(disclosure).toHaveAttribute('open');
    expect(reasonLine).toBeVisible();
    for (const element of collapsed) expect(element).toBeVisible();
  });

  it('sits under the editor tour\u2019s dimming shield, inert, while the tour runs', async () => {
    readStatusMock.mockResolvedValue({ health: { status: 'ok', release: 3 } });
    hostedCheckMock.mockResolvedValue({
      release: 3, app: 'app-a', servedRelease: 4, servedApp: 'app-b', behind: true,
      resolution: { installedRelease: 3, servedRelease: 4, releaseBehind: true },
    });
    vi.resetModules();
    const { QuietUpdateNotice: TourPageNotice } = await import('./QuietUpdateNotice.tsx');
    const { startEditorTour, exitEditorTour } = await import('@/shared/state/editorTourStore.ts');
    const { UI_Z_LAYERS } = await import('@/shared/lib/uiLayers.ts');
    render(<TourPageNotice connection={{ isConnected: true, managedByPinokio: false } as never} />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const notice = await screen.findByTestId('quiet-update-notice');
    expect(notice).toHaveClass('z-[100110]');
    expect(notice.style.zIndex).toBe('');
    expect(notice).not.toHaveAttribute('inert');
    act(() => startEditorTour());
    expect(Number(notice.style.zIndex)).toBeLessThan(UI_Z_LAYERS.EDITOR_TOUR_SHIELD);
    expect(notice).toHaveAttribute('inert');
    act(() => exitEditorTour());
    expect(notice.style.zIndex).toBe('');
    expect(notice).not.toHaveAttribute('inert');
  });
});

describe('required notice while an update is under way', () => {
  afterEach(() => { vi.doUnmock('@/shared/lib/updates/useInstallerUpdate.ts'); });

  /** A fresh page load whose shared update operation is in the given state, so the remount keeps reading the same state. */
  async function requiredPage(state: Record<string, unknown>) {
    readStatusMock.mockResolvedValue({ health: { status: 'ok', release: 12 } });
    hostedCheckMock.mockResolvedValue({
      release: 12, app: 'app-a', servedRelease: 13, servedApp: 'app-b', behind: true,
      resolution: { installedRelease: 12, servedRelease: 13, requiredRelease: 13, requiredReason: 'security fix', releaseBehind: true },
    });
    vi.resetModules();
    vi.doMock('@/shared/lib/updates/useInstallerUpdate.ts', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@/shared/lib/updates/useInstallerUpdate.ts')>()),
      useInstallerUpdate: () => ({
        releaseStatus: null, installType: 'installer', available: false, updateReason: undefined, updated: null,
        pending: false, error: null, restartRequired: false, fresh: true, status: null, start: vi.fn(), refresh: vi.fn(), ...state,
      }),
    }));
    const { QuietUpdateNotice: Notice } = await import('./QuietUpdateNotice.tsx');
    const element = <Notice connection={{ isConnected: true, managedByPinokio: false } as never} />;
    const mount = async () => {
      const view = render(element);
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      return { view, element, notice: await screen.findByTestId('quiet-update-notice') };
    };
    return mount;
  }

  it.each([
    ['failed to start', { error: 'Astrid could not start the update. Check its status before trying again.' }, 'Astrid could not start the update. Check its status before trying again.'],
    ['failed', { status: { state: 'terminal', outcome: 'failed' } }, ASTRID_STATUS_COPY.repairDescription],
    ['in progress', { pending: true }, 'Update in progress. Astrid may disconnect while it restarts.'],
    ['needing a restart', { restartRequired: true }, 'Astrid restarted. Reload when your drafts can be saved.'],
  ] as const)('opens, without a click, for an update %s, and again after a remount', async (_label, state, line) => {
    const mount = await requiredPage(state);
    for (const pass of ['first mount', 'remount']) {
      const { view, notice } = await mount();
      const disclosure = within(notice).getByTestId('required-update-reason');
      expect(disclosure, pass).toHaveAttribute('open');
      expect(within(notice).getByText(line)).toBeVisible();
      view.unmount();
    }
  });

  it.each([
    [renderedManifest.versions, 'Astrid updated: 0.0.15 → 0.1.0'],
    [{ '16': '0.1.0' }, 'Astrid updated: an earlier version → 0.1.0'],
  ] as const)('shows version labels on a finished update', async (versions, line) => {
    await requiredPage({ updated: { from: 15, to: 16, until: Date.now() + 8000 }, releaseStatus: {
      release: 16, servedRelease: 16, versions, resolution: { installedRelease: 16, servedRelease: 16 },
    } });
    const { QuietUpdateNotice: Notice } = await import('./QuietUpdateNotice.tsx');
    render(<Notice connection={{ isConnected: true, managedByPinokio: false } as never} />);
    expect(await screen.findByTestId('update-finished-notice')).toHaveTextContent(line);
  });

  const receiptCases = [
    { name: 'warning', status: 200, resultStatus: 'updated', lines: ["Astrid updated: Release 15 → Release 16, but its skills couldn't be refreshed.", "Next: to refresh Astrid's skills, rerun the install line with --skills on (replace this flag in the Way back line).", 'Details: /home/user/install.log'], copy: "Astrid updated: 0.0.15 → 0.1.0, but its skills couldn't be refreshed.", fallback: false, reload: true },
    { name: 'warning with page-only version metadata', pageOnly: true, status: 200, resultStatus: 'updated', lines: ["Astrid updated: Release 15 → Release 16, but its skills couldn't be refreshed.", "Next: to refresh Astrid's skills, rerun the install line with --skills on (replace this flag in the Way back line).", 'Details: /home/user/install.log'], copy: "Astrid updated: 0.0.15 → 0.1.0, but its skills couldn't be refreshed.", fallback: false, reload: true },
    { name: 'unmapped warning', status: 200, resultStatus: 'updated', lines: ["Astrid updated: Release 15 → Release 16, but its skills couldn't be refreshed.", "Next: to refresh Astrid's skills, rerun the install line with --skills on (replace this flag in the Way back line).", 'Details: /home/user/install.log'], copy: "Astrid updated: an earlier version → 0.1.0, but its skills couldn't be refreshed.", fallback: true, reload: true },
    { name: 'failed', status: 422, resultStatus: 'failed', lines: ['Astrid did NOT update: the update stopped with an error.', 'Astrid is still Release 15.', 'Next: open astrid.haus > Settings > Updates > Download diagnostics, and send it to support.', 'Details: /home/user/install.log'], copy: 'Astrid is still 0.0.15.', fallback: false, reload: false },
    { name: 'unmapped failed', status: 422, resultStatus: 'failed', lines: ['Astrid did NOT update: the update stopped with an error.', 'Astrid is still Release 15.', 'Next: open astrid.haus > Settings > Updates > Download diagnostics, and send it to support.', 'Details: /home/user/install.log'], copy: 'Astrid is still an earlier version.', fallback: true, reload: false },
    { name: 'not updated', status: 200, resultStatus: 'not-updated', lines: ['Astrid did NOT update. It is still Release 15; Release 16 is available.', "Why: there isn't enough free disk space for the update.", 'Your projects are safe — nothing was changed.', 'Next: free up at least the amount named above, then run the same command again.', 'Details: /home/user/install.log'], copy: 'Astrid did NOT update. It is still 0.0.15; 0.1.0 is available.', fallback: false, reload: false },
    { name: 'rolled back', status: 422, resultStatus: 'failed', lines: ["Astrid did NOT update: the new version didn't start.", 'Astrid went back to Release 15. Your projects are unchanged.', 'Run the same command again. If it fails twice, do the next step.', 'Next: open astrid.haus > Settings > Updates > Download diagnostics, and send it to support.', 'Details: /home/user/install.log'], copy: 'Astrid went back to 0.0.15. Your projects are unchanged.', fallback: false, reload: false },
    { name: 'unmapped rolled back', status: 422, resultStatus: 'failed', lines: ["Astrid did NOT update: the new version didn't start.", 'Astrid went back to Release 15. Your projects are unchanged.', 'Run the same command again. If it fails twice, do the next step.', 'Next: open astrid.haus > Settings > Updates > Download diagnostics, and send it to support.', 'Details: /home/user/install.log'], copy: 'Astrid went back to an earlier version. Your projects are unchanged.', fallback: true, reload: false },
    { name: 'recovered', status: 200, resultStatus: 'recovered', lines: ["Astrid did NOT update: the new version didn't start.", 'Astrid went back to Release 15. Your projects are unchanged.', 'Next: Run the same command again.', 'Details: /home/user/install.log'], copy: 'Astrid went back to 0.0.15. Your projects are unchanged.', fallback: false, reload: true },
  ] as const;
  it.each(receiptCases)('fully-local $name uses public versions and keeps the receipt actions and diagnostics', async (receipt) => {
    const { status, resultStatus, lines, copy, fallback, reload } = receipt;
    const pageOnly = 'pageOnly' in receipt && receipt.pageOnly;
    const versions = fallback ? { '16': '0.1.0' } : renderedManifest.versions;
    const mount = await requiredPage({
      // Local launcher updates are started in Settings; the notice keeps its route there.
      installType: 'fully-local', available: false, releaseStatus: pageOnly ? null : {
        release: 15, servedRelease: 16, versions,
        resolution: { installedRelease: 15, servedRelease: 16, releaseBehind: true },
      },
    });
    if (pageOnly) hostedCheckMock.mockResolvedValue({
      release: 15, app: 'local', servedRelease: 16, servedApp: renderedManifest.app.sha, behind: true, versions,
      resolution: { installedRelease: 15, servedRelease: 16, releaseBehind: true },
    });
    const previousFetch = fetch;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) === '/__astrid/local-update-page') return new Response(JSON.stringify({ url: 'http://127.0.0.1:5000/page-update', token: 'test' }));
      if (String(input) === 'http://127.0.0.1:5000/page-update') return new Response(JSON.stringify({ result: { status: resultStatus, lines } }), { status });
      return previousFetch(input, init);
    }));
    const { pageLocalUpdate } = await import('@/shared/lib/updates/updateOperation.ts');
    const update = pageLocalUpdate();
    try {
      await update.start();
      const { view, notice } = await mount();
      const message = within(notice).getByText((_, node) => node?.tagName === 'P' && !!node.textContent?.includes(copy));
      expect(message).toHaveTextContent(lines[lines.length - 2]);
      expect(message).toHaveTextContent('Details: /home/user/install.log');
      expect(message.textContent).not.toMatch(/Release \d+/);
      expect(within(notice).getByRole('button', { name: 'See updates' })).toBeVisible();
      if (reload) expect(within(notice).getByRole('button', { name: 'Reload' })).toBeVisible();
      else expect(within(notice).queryByRole('button', { name: 'Reload' })).toBeNull();
      if (resultStatus !== 'updated') expect(within(notice).getByRole('button', { name: 'Download diagnostics' })).toBeVisible();
      view.unmount();
    } finally {
      update.reset();
      vi.stubGlobal('fetch', previousFetch);
    }
  });

  it('names the versions on the required too-old card from page status alone', async () => {
    const mount = await requiredPage({});
    hostedCheckMock.mockResolvedValue({
      release: 1, app: 'app-a', servedRelease: 16, servedApp: 'app-b', behind: true,
      versions: renderedManifest.versions,
      resolution: { installedRelease: 1, servedRelease: 16, requiredRelease: 15, requiredReason: 'security fix', releaseBehind: true },
    });
    const { notice } = await mount();
    expect(within(notice).getByText('Astrid 0.1.0 is ready')).toBeVisible();
    expect(within(notice).getByText(/You have 0\.0\.1\. Versions before 0\.0\.10/)).toBeInTheDocument();
  });

  it('stays collapsed while idle, and again after a remount', async () => {
    const mount = await requiredPage({});
    for (const pass of ['first mount', 'remount']) {
      const { view, notice } = await mount();
      expect(within(notice).getByTestId('required-update-reason'), pass).not.toHaveAttribute('open');
      expect(within(notice).getByText('Copy instructions for your agent')).not.toBeVisible();
      view.unmount();
    }
  });

  it('keeps the user\u2019s own toggle for the state it was made in, and reopens for a new one', async () => {
    const state: Record<string, unknown> = {};
    const mount = await requiredPage(state);
    const { view, element, notice } = await mount();
    const disclosure = within(notice).getByTestId('required-update-reason');
    const summary = disclosure.querySelector('summary')!;
    const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const rerender = async () => { view.rerender(cloneElement(element)); await settle(); };
    // Idle: the user opens it, then closes it again, and a re-render keeps it closed.
    fireEvent.click(summary);
    await settle();
    expect(disclosure).toHaveAttribute('open');
    fireEvent.click(summary);
    await settle();
    expect(disclosure).not.toHaveAttribute('open');
    await rerender();
    expect(disclosure).not.toHaveAttribute('open');
    // An update starting is a new state: the card reopens with its status line.
    state.pending = true;
    await rerender();
    expect(disclosure).toHaveAttribute('open');
    expect(within(notice).getByText('Update in progress. Astrid may disconnect while it restarts.')).toBeVisible();
    // Closed during that run, it stays closed for that run.
    fireEvent.click(summary);
    await settle();
    expect(disclosure).not.toHaveAttribute('open');
    await rerender();
    expect(disclosure).not.toHaveAttribute('open');
  });

  it('reopens with the failure when an update the user closed while it ran then fails', async () => {
    const state: Record<string, unknown> = { pending: true };
    const mount = await requiredPage(state);
    const { view, element, notice } = await mount();
    const disclosure = within(notice).getByTestId('required-update-reason');
    const summary = disclosure.querySelector('summary')!;
    const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const rerender = async () => { view.rerender(cloneElement(element)); await settle(); };
    expect(disclosure).toHaveAttribute('open');
    fireEvent.click(summary);
    await settle();
    expect(disclosure).not.toHaveAttribute('open');
    // The run ends in failure: a new problem the closed card must not hide.
    state.pending = false;
    state.status = { state: 'terminal', outcome: 'failed' };
    await rerender();
    expect(disclosure).toHaveAttribute('open');
    expect(within(notice).getByText(ASTRID_STATUS_COPY.repairDescription)).toBeVisible();
    // Closed during the failure, it stays closed for that failure.
    fireEvent.click(summary);
    await settle();
    await rerender();
    expect(disclosure).not.toHaveAttribute('open');
  });

  /** Mounts a required page in `state`, with helpers to toggle the card and re-render after `state` changes. */
  async function steppedPage(state: Record<string, unknown>) {
    const mount = await requiredPage(state);
    const { view, element, notice } = await mount();
    const disclosure = within(notice).getByTestId('required-update-reason');
    const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    return {
      notice, disclosure,
      toggle: async () => { fireEvent.click(disclosure.querySelector('summary')!); await settle(); },
      rerender: async () => { view.rerender(cloneElement(element)); await settle(); },
    };
  }
  const FAILED = { pending: false, status: { state: 'terminal', outcome: 'failed' } };

  it('reopens when a retry fails the same way again', async () => {
    const state: Record<string, unknown> = { ...FAILED };
    const page = await steppedPage(state);
    expect(page.disclosure).toHaveAttribute('open');
    await page.toggle();
    expect(page.disclosure).not.toHaveAttribute('open');
    // The user retries: the run is a new state, so the card opens again.
    Object.assign(state, { pending: true, status: null });
    await page.rerender();
    expect(page.disclosure).toHaveAttribute('open');
    // The retry ends in the identical failure: the close was made for the first failure, so the card stays open.
    Object.assign(state, FAILED);
    await page.rerender();
    expect(page.disclosure).toHaveAttribute('open');
    expect(within(page.notice).getByText(ASTRID_STATUS_COPY.repairDescription)).toBeVisible();
  });

  it('reopens when an error appears while the update is still pending', async () => {
    const state: Record<string, unknown> = { pending: true };
    const page = await steppedPage(state);
    await page.toggle();
    expect(page.disclosure).not.toHaveAttribute('open');
    state.error = 'Astrid could not start the update. Check its status before trying again.';
    await page.rerender();
    expect(page.disclosure).toHaveAttribute('open');
    expect(within(page.notice).getByText('Astrid could not start the update. Check its status before trying again.')).toBeVisible();
  });

  it('opens for a rolled-back update, with its line', async () => {
    const page = await steppedPage({ status: { state: 'terminal', outcome: 'rolled_back' } });
    expect(page.disclosure).toHaveAttribute('open');
    expect(within(page.notice).getByText('The update did not finish. Astrid was restored to its previous version.')).toBeVisible();
    expect(within(page.notice).getByRole('button', { name: 'Reload' })).toBeVisible();
  });

  it('opens for a finished update that offers Reload', async () => {
    const page = await steppedPage({ status: { state: 'terminal', outcome: 'updated' } });
    expect(page.disclosure).toHaveAttribute('open');
    expect(within(page.notice).getByRole('button', { name: 'Reload' })).toBeVisible();
  });

  it('keeps a close made during a failure through re-renders that change nothing', async () => {
    const state: Record<string, unknown> = { ...FAILED };
    const page = await steppedPage(state);
    expect(page.disclosure).toHaveAttribute('open');
    await page.toggle();
    for (let pass = 0; pass < 3; pass += 1) {
      await page.rerender();
      expect(page.disclosure, `re-render ${pass + 1}`).not.toHaveAttribute('open');
    }
  });

  it.each([
    ['schema incompatibility', { releaseStatus: { resolution: { installedRelease: 12, servedRelease: 12, compatibility: { kind: 'schema', detail: 'This Astrid speaks an older schema.' } } } }, 'This Astrid speaks an older schema.'],
    ['repair', { releaseStatus: { resolution: { installedRelease: 12, servedRelease: 12 } }, updateReason: 'needs-repair' }, INSTALLER_UPDATE_REASON_MESSAGES['needs-repair']],
  ] as const)('keeps a %s update card expanded, as before, with no Required badge', async (_label, state, body) => {
    const mount = await requiredPage(state);
    const { notice } = await mount();
    expect(within(notice).queryByTestId('required-update-reason')).not.toBeInTheDocument();
    expect(notice.querySelector('details')).toBeNull();
    expect(within(notice).queryByText('Required')).not.toBeInTheDocument();
    expect(within(notice).queryByText('Show how')).not.toBeInTheDocument();
    expect(notice).not.toHaveClass('max-h-[min(60vh,32rem)]');
    expect(within(notice).getByText('Update Astrid')).toBeVisible();
    expect(within(notice).getByText(body)).toBeVisible();
    expect(within(notice).getByText('Copy instructions for your agent')).toBeVisible();
    expect(within(notice).getByText('Run it yourself')).toBeVisible();
  });
});

describe('local source checkout notice', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  /** A local launcher's report for the checkout it runs: its own release numbers beside `reason: source`, which is no release. */
  function localLauncherReport(resolution: Record<string, unknown>) {
    vi.stubEnv('VITE_ASTRID_LOCAL_UPDATE_STATUS', '1');
    readStatusMock.mockResolvedValue({ health: { status: 'ok', release: 0, identity: { managed_by: 'source', release: 0 } } });
    localCheckMock.mockResolvedValue({
      release: 0, app: 'checkout-app', servedRelease: 12, servedApp: 'served-app', behind: true, managedBy: 'source', resolution,
    });
  }

  /** Mounts one page load's notice; the status read is cached per module instance, so each page load needs a fresh module graph. */
  async function mountNotice() {
    vi.resetModules();
    const { QuietUpdateNotice: Notice } = await import('./QuietUpdateNotice.tsx');
    render(<Notice connection={{ isConnected: true, managedByPinokio: false } as never} />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }

  it('floats no toast over the page for a source checkout, even one that reads as behind', async () => {
    localLauncherReport({ installedRelease: 0, servedRelease: 12, releaseBehind: true, updateReason: 'source' });
    await mountNotice();

    // The launcher reported (so this page load reached its decision) and the checkout's line is still not a floating toast.
    expect(localCheckMock).toHaveBeenCalled();
    expect(screen.queryByTestId('quiet-update-notice')).not.toBeInTheDocument();
    expect(screen.queryByText('Update unavailable')).not.toBeInTheDocument();
    expect(screen.queryByText(INSTALLER_UPDATE_REASON_MESSAGES.source)).not.toBeInTheDocument();
  });

  it('still floats the release notice when the same local page has a release of its own', async () => {
    localLauncherReport({ installedRelease: 10, servedRelease: 11, releaseBehind: true });
    await mountNotice();

    const notice = await screen.findByTestId('quiet-update-notice');
    expect(notice).toHaveTextContent('Update available');
    expect(within(notice).getByRole('button', { name: 'See updates' })).toBeVisible();
  });

  it('still floats a release this page is required to take', async () => {
    localLauncherReport({ installedRelease: 12, servedRelease: 13, requiredRelease: 13, requiredReason: 'security fix', releaseBehind: true });
    await mountNotice();

    expect(await screen.findByTestId('quiet-update-notice')).toHaveTextContent('This update is required: security fix');
  });
});
