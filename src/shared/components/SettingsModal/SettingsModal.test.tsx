// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SCHEMA_DIGEST } from '@/integrations/runtime/generated-contract-metadata.ts';
import { RUNTIME_CONNECTION_COPY as COPY, withBrowser } from '@/shared/components/RuntimeConnection/copy.ts';
import { ASTRID_STATUS_COPY as STATUS_COPY } from './sections/astridStatusCopy.ts';
import { SOURCE_SCHEMA_MISMATCH_ACTION } from '@/integrations/runtime/runtime-update-contract.mjs';

const {
  connectionMock, readStatusMock, readHealthMock,
  packAvailabilityMock, packViewMock, packChoicesMock, packPreviewMock, packCommitMock, packCancelMock,
} = vi.hoisted(() => ({
  connectionMock: { value: null as unknown },
  readStatusMock: vi.fn(),
  readHealthMock: vi.fn(),
  packAvailabilityMock: vi.fn(),
  packViewMock: vi.fn(),
  packChoicesMock: vi.fn(),
  packPreviewMock: vi.fn(),
  packCommitMock: vi.fn(),
  packCancelMock: vi.fn(),
}));

vi.mock('@/integrations/runtime/RuntimeConnectionProvider.tsx', () => ({
  useRuntimeConnection: () => connectionMock.value,
}));
// The section dials the pack-management door through this class; the refusal-reason helper stays a small stub here
// (clientPackManagement.test.ts proves the real one).
vi.mock('@/integrations/runtime/client.ts', () => ({
  packManagementRefusalReason: (error: unknown) => {
    const reason = (error as { details?: { reason?: unknown } } | null)?.details?.reason;
    return typeof reason === 'string' && reason ? reason : undefined;
  },
  AstridRuntimeClient: class {
    readStatus = readStatusMock;
    readInstallerUpdateHealth = readHealthMock;
    packManagementAvailability = packAvailabilityMock;
    readPackManagementView = packViewMock;
    readPackManagementChoices = packChoicesMock;
    previewPackManagement = packPreviewMock;
    commitPackManagement = packCommitMock;
    cancelPackManagement = packCancelMock;
  },
}));
vi.mock('@/shared/hooks/mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/shared/hooks/useModal', () => ({
  useLargeModal: () => ({
    className: '', style: {}, isMobile: false, headerClass: '', scrollClass: '', footerClass: '',
  }),
}));
vi.mock('@/shared/hooks/useScrollFade', () => ({ useScrollFade: () => ({ showFade: false, scrollRef: { current: null } }) }));
vi.mock('@/shared/components/TimeOfDay/TimeOfDayControl', () => ({ TimeOfDayControl: () => <div /> }));

import { SettingsModal } from './SettingsModal';

type Status = 'connected' | 'connecting' | 'needs_permission' | 'blocked' | 'not_running' | 'refused' | 'update_needed';

function connection(status: Status, overrides: Record<string, unknown> = {}) {
  const state = status === 'connected'
    ? { status, realm: { realm_id: 'realm-1', display_name: 'My Studio' } }
    : { status };
  return {
    gated: true,
    state,
    isConnected: status === 'connected',
    connectedBefore: true,
    isBooting: false,
    isChecking: false,
    realmName: status === 'connected' ? 'My Studio' : null,
    schemaDigest: status === 'connected' ? SCHEMA_DIGEST : null,
    connect: vi.fn(),
    ...overrides,
  };
}

function renderSettings() {
  render(
    <SettingsModal
      isOpen
      onOpenChange={vi.fn()}
    />,
  );
  const section = screen.getByRole('region', { name: STATUS_COPY.title });
  expect(screen.getAllByRole('region')[0]).toHaveAccessibleName('Updates');
  expect(screen.queryByText(/^Last result:/)).toBeNull();
  expect(screen.queryByText('No update log yet.')).toBeNull();
  expect(screen.queryByRole('region', { name: 'Connection' })).toBeNull();
  return section;
}

beforeEach(() => {
  connectionMock.value = connection('connected');
  readHealthMock.mockReset().mockRejectedValue(new Error('No installer health in these tests'));
  readStatusMock.mockReset().mockResolvedValue({
    health: { status: 'ok', protocol: 'workspace.v1', schema_digest: SCHEMA_DIGEST, services: [] },
    realm: { realm_id: 'realm-1', display_name: 'My Studio', version: 1, created_at: '2026-01-01T00:00:00Z' },
  });
  packAvailabilityMock.mockReset().mockResolvedValue({ available: true });
  packViewMock.mockReset().mockResolvedValue({ version: 1, revision: 1, transaction_id: null, packs: [], problems: [] });
  packChoicesMock.mockReset();
  packPreviewMock.mockReset();
  packCommitMock.mockReset();
  packCancelMock.mockReset();
});

describe('SettingsModal Astrid status', () => {
  it('says it is connected, names the workspace and shows the Runtime and Workspace marks only', async () => {
    const section = renderSettings();

    fireEvent.click(await within(section).findByRole('button', { name: 'Details' }));
    expect(await within(section).findByText('My Studio')).toBeInTheDocument();
    expect(within(section).getByRole('status')).toHaveTextContent(STATUS_COPY.connected);
    expect(within(section).getByText(STATUS_COPY.workspaceName).closest('div')).toHaveTextContent('My Studio');
    expect(within(section).getByText('Runtime')).toHaveAttribute('data-state', 'pass');
    expect(section.querySelector('[data-check="workspace"]')).toHaveAttribute('data-state', 'pass');
    // One status read per Settings open. The Updates section reads installer health instead (it must also work
    // when the Runtime's schema differs, which readStatus rejects), so it no longer adds a second status read.
    expect(readStatusMock).toHaveBeenCalledTimes(1);
    expect(within(section).queryByText('Tools')).toBeNull();
    expect(within(section).queryByText(COPY.updateNeeded.title)).toBeNull();
  });

  it('names an Astrid with another schema and leaves the update itself to the Updates section', async () => {
    connectionMock.value = connection('update_needed');
    const section = renderSettings();

    expect(within(section).getByRole('status')).toHaveTextContent(STATUS_COPY.updateNeeded);
    expect(within(section).getByText(STATUS_COPY.outOfDateDetail.runtime)).toBeTruthy();
    expect(within(section).queryByText(STATUS_COPY.connected)).toBeNull();
    // No second set of update actions, and no Details button pointing at the section above.
    expect(within(section).queryByRole('code')).toBeNull();
    expect(within(section).queryByRole('button', { name: 'Details' })).toBeNull();
    expect(within(section).queryByRole('button', { name: 'Copy instructions for your agent' })).toBeNull();
    expect(readStatusMock).not.toHaveBeenCalled();
    // Without a release reading the Updates section cannot tell which side is newer, so it offers diagnosis
    // rather than an update action for the schema mismatch.
    const updates = screen.getByRole('region', { name: 'Updates' });
    await waitFor(() => expect(within(updates).getByRole('status')).toHaveTextContent(/Could not check/i));
    expect(within(updates).queryByText(COPY.updateNeeded.sentence)).toBeNull();
    expect(within(updates).queryByText(SOURCE_SCHEMA_MISMATCH_ACTION)).toBeNull();
    expect(within(updates).getByRole('button', { name: 'Download diagnostics' })).toBeInTheDocument();
  });

  it('says Astrid is running but refused this page, while the marks keep looking', () => {
    connectionMock.value = connection('refused');
    const section = renderSettings();

    expect(within(section).getByRole('status')).toHaveTextContent(STATUS_COPY.refused);
    expect(STATUS_COPY.refused).toBe('Running, but refused this page');
    expect(within(section).queryByText(STATUS_COPY.notRunning)).toBeNull();
    expect(readStatusMock).not.toHaveBeenCalled();
  });

  it('gives the not-running step while the marks keep looking', () => {
    connectionMock.value = connection('not_running');
    const section = renderSettings();

    expect(within(section).getByRole('status')).toHaveTextContent(STATUS_COPY.notRunning);
    expect(within(section).getByText(COPY.notRunning.sentence)).toBeTruthy();
    for (const name of ['Runtime', 'Workspace']) {
      expect(within(section).getByText(name)).toHaveAttribute('data-state', 'checking');
    }
    expect(readStatusMock).not.toHaveBeenCalled();
  });

  it('offers Connect while the browser has not been asked, and nothing else checks then', () => {
    const value = connection('needs_permission');
    connectionMock.value = value;
    const section = renderSettings();

    expect(within(section).getByRole('status')).toHaveTextContent(COPY.permission.title);
    expect(within(section).getByText(withBrowser(COPY.permission.sentence))).toBeInTheDocument();
    expect(within(section).queryByText('Runtime')).toBeNull();
    fireEvent.click(within(section).getByRole('button', { name: COPY.permission.connect }));
    expect(value.connect).toHaveBeenCalledTimes(1);
    expect(readStatusMock).not.toHaveBeenCalled();
  });

  it('gives the browser steps when it blocks this page', () => {
    connectionMock.value = connection('blocked');
    const section = renderSettings();

    expect(within(section).getByRole('status')).toHaveTextContent(STATUS_COPY.blocked);
    expect(within(section).getByText(COPY.blocked.steps.join(' '))).toBeTruthy();
    expect(within(section).queryByRole('button')).toBeNull();
    expect(readStatusMock).not.toHaveBeenCalled();
  });
});

describe('SettingsModal layout', () => {
  it('gives every section a title, in one order', () => {
    render(<SettingsModal isOpen onOpenChange={vi.fn()} onReplayTour={vi.fn()} />);
    const regions = screen.getAllByRole('region');
    expect(regions.map((region) => region.getAttribute('aria-labelledby') && document.getElementById(region.getAttribute('aria-labelledby')!)?.textContent))
      .toEqual(['Updates', STATUS_COPY.title, 'Appearance', 'Tour']);
    for (const region of regions) {
      expect(within(region).getAllByRole('heading', { level: 2 })).toHaveLength(1);
    }
  });

  it('opens on its title rather than the first control, so nothing is highlighted while the update check runs', async () => {
    // While the check runs, Check for updates is disabled: the dialog's default focus (its first enabled control)
    // used to be the Diagnostics disclosure, which then showed a focus ring as Settings opened.
    readHealthMock.mockReturnValue(new Promise(() => undefined));
    render(<SettingsModal isOpen onOpenChange={vi.fn()} />);
    const title = screen.getByRole('heading', { name: 'App Settings' });
    await waitFor(() => expect(title).toHaveFocus());
    expect(screen.getByRole('button', { name: 'Check for updates' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Diagnostics' })).not.toHaveFocus();
    expect(screen.getByRole('button', { name: 'Download diagnostics' })).not.toHaveFocus();
  });
});

describe('SettingsModal pack management', () => {
  it('mounts the pack view and reads it through the PK-9-app client', async () => {
    packViewMock.mockResolvedValue({
      version: 1, revision: 4, transaction_id: null,
      packs: [{
        pack_id: 'nkd', installed: true, origin: 'release', source: 'github.com/banodoco/nkd',
        commit: 'a'.repeat(40), digest: `sha256:${'b'.repeat(64)}`,
        public_entries: [{ id: 'nkd', active: true }],
        requires: [], required_by: [], recommends: [], recommended_by: [],
        extends: [], extended_by: [], calls: [], used_by: [],
      }],
      problems: [],
    });

    render(<SettingsModal isOpen onOpenChange={vi.fn()} />);

    expect(await screen.findByText('nkd')).toBeInTheDocument();
    expect(packAvailabilityMock).toHaveBeenCalledTimes(1);
    expect(packViewMock).toHaveBeenCalledTimes(1);
    expect(packChoicesMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('checkbox', { name: 'Include nkd' })).toBeNull();

    packChoicesMock.mockResolvedValue({ revision: 4, offered: ['ramp'], restorable: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Choose add-ons' }));
    expect(await screen.findByRole('checkbox', { name: 'Include ramp' })).toBeInTheDocument();
    expect(packChoicesMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('checkbox', { name: 'Include nkd' })).toBeNull();
  });

  it('explains unavailable pack management on an older Runtime instead of hiding it', async () => {
    packAvailabilityMock.mockResolvedValue({
      available: false, reason: 'runtime-too-old',
      message: 'This Astrid Runtime is older than pack management. Update Astrid, then reconnect.',
    });

    render(<SettingsModal isOpen onOpenChange={vi.fn()} />);

    expect(await screen.findByText(/older than pack management/)).toBeInTheDocument();
    expect(packViewMock).not.toHaveBeenCalled();
  });
});
