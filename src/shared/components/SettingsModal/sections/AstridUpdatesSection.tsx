import { useEffect, useState } from 'react';
import { Button } from '@/shared/components/ui/button.tsx';
import { runtimeOrigin } from '@/integrations/runtime/connection.ts';
import { AstridRuntimeClient } from '@/integrations/runtime/client.ts';
import { useRuntimeConnection } from '@/integrations/runtime/RuntimeConnectionProvider.tsx';
import { UpdateResolutionActions } from '@/shared/components/RuntimeConnection/UpdateResolutionActions.tsx';
import { CopyCommandRow } from '@/shared/components/RuntimeConnection/CopyInstallCommand.tsx';
import { DiagnosticsFallback } from '@/shared/components/RuntimeConnection/DownloadDiagnosticsButton.tsx';
import { fetchDiagnosticsReport, saveDiagnosticsReport } from '@/shared/components/RuntimeConnection/diagnosticsDownload.ts';
import { ASTRID_COMMANDS, installCommand, LOCAL_REPAIR, RUNTIME_CONNECTION_COPY, updateDirectionForStatus, updateNeededSentence, type UpdateDirection } from '@/shared/components/RuntimeConnection/copy.ts';
import { detectPlatform } from '@/shared/hooks/platformInstall/platformDetection.ts';
import { isSourceCheckoutNotice, resolveUpdate, type UpdateResolution } from '@/shared/lib/updates/resolveUpdate.ts';
import { loadLocalPageStatus, localUpdateStatus, pageInstallType } from '@/shared/lib/updates/pageUpdateStatus.ts';
import { checkHostedUpdate, type UpdateStatus } from '@/shared/lib/updates/updateStatus.ts';
import { updateAvailableVersionLine, versionLabel } from '@/shared/lib/updates/releaseVersion.ts';
import { APP_BUILD } from '@/shared/lib/updates/appBuildWatch.ts';
import { useInstallerUpdate } from '@/shared/lib/updates/useInstallerUpdate.ts';
import { installerOutcomeMessage, installerUpdateFailed, installerUpdateLine } from '@/shared/lib/updates/updateOperation.ts';
import { lastRunFromReport, lastRunNotice } from '@/shared/lib/updates/lastRun.ts';
import { updatedLine } from '@/shared/lib/updates/liveUpdate.ts';
import { usePageStale } from '@/shared/components/RuntimeConnection/AppBuildProvider.tsx';
import { astridOutOfDate } from './ConnectionSection.tsx';
import { ASTRID_STATUS_COPY } from './astridStatusCopy.ts';
import { SettingsDetail, SettingsDisclosureRow, SettingsRow, SettingsSection, SettingsValue } from '../SettingsLayout.tsx';

type CheckState = 'checking' | 'ready' | 'error';

/** The diagnostics report walks the program folder, so it is re-read gently while Settings is open. */
const DIAGNOSTICS_REFRESH_MS = 30_000;

function shortBuild(build: string): string {
  return /^[0-9a-f]{8,}$/i.test(build) ? build.slice(0, 7) : build;
}

export function AstridUpdatesSection({ isOpen }: { readonly isOpen: boolean }) {
  const connection = useRuntimeConnection();
  const operation = useInstallerUpdate(connection);
  const pageStale = usePageStale();
  const local = localUpdateStatus();
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [state, setState] = useState<CheckState>('checking');
  const [error, setError] = useState('');
  const [resolution, setResolution] = useState<UpdateResolution | null>(null);
  const [diagnostics, setDiagnostics] = useState('');
  const [diagnosticsError, setDiagnosticsError] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [downloadTried, setDownloadTried] = useState(false);

  const loadDiagnostics = async () => {
    try {
      const report = await fetchDiagnosticsReport(fetch);
      setDiagnostics(report);
      setDiagnosticsError(false);
      return report;
    } catch {
      setDiagnostics('');
      setDiagnosticsError(true);
      return '';
    }
  };

  const downloadDiagnostics = async () => {
    setDownloadTried(true);
    const report = diagnostics || await loadDiagnostics();
    if (!report) return;
    try {
      saveDiagnosticsReport(report);
      setDiagnosticsError(false);
    } catch {
      setDiagnosticsError(true);
    }
  };

  const installType = operation.installType;
  const outOfDate = astridOutOfDate(connection);
  // The raw resolution numbers decide direction; the display fallback release never does, so a missing or
  // malformed installed number is unknown, not behind. A source checkout always reports release 0, so its
  // numbers can never prove it behind; source keeps its "update your checkouts" path on the mismatch alone,
  // whatever the release numbers say.
  const directionForStatus = (value: UpdateStatus, type: typeof installType): UpdateDirection => type === 'source' ? 'behind' : updateDirectionForStatus(value);
  // A digest mismatch alone must not produce an update: it can mean this Astrid is newer, not older. Only a known
  // behind release turns the Runtime mismatch into the schema update `resolveUpdate` decides on; equal, ahead and
  // unknown directions get no update offer there. The chat flag itself says chat is older than this page, so it
  // keeps its update card even when the Runtime release is current.
  const compatibilityFor = (type: typeof installType, direction: UpdateDirection) => {
    if (!outOfDate) return undefined;
    if (outOfDate === 'chat') return { kind: 'schema' as const, detail: updateNeededSentence(type === 'pinokio', true) };
    return direction === 'behind' ? { kind: 'schema' as const, detail: updateNeededSentence(type === 'pinokio') } : undefined;
  };

  const check = async () => {
    setState('checking');
    setError('');
    void operation.refresh();
    try {
      let next: UpdateStatus;
      if (local) {
        next = await loadLocalPageStatus();
      } else {
        // A schema-incompatible Runtime can still expose authenticated health
        // and installer status without a workspace session. Older test and
        // embedded values fall back to the established connection signal.
        const canReadInstallerStatus = connection.isAuthenticated ?? connection.isConnected;
        if (!connection.isConnected && !(connection.state?.status === 'update_needed' && canReadInstallerStatus)) {
          throw new Error('Connect to Astrid before checking its release.');
        }
        const health = operation.health ?? await new AstridRuntimeClient().readInstallerUpdateHealth();
        next = await checkHostedUpdate(health);
      }
      setStatus(next);
      // On the same-origin page the install type comes from the identity this status was read with, not the operation's health.
      const reportedType = local ? pageInstallType(next.managedBy, connection.managedByPinokio) : installType;
      // The local launcher's own reason (`source`) is part of the status it just returned; the operation's `undefined` must not erase it.
      setResolution(resolveUpdate({ ...next.resolution, versions: next.versions, compatibility: compatibilityFor(reportedType, directionForStatus(next, reportedType)), installType: reportedType, updateNowAvailable: false, selfUpdate: operation.status?.self_update ?? next.selfUpdate, updateReason: operation.updateReason ?? next.resolution.updateReason }, 'settings'));
      setState('ready');
    } catch {
      setStatus(null);
      // The chat flag itself is evidence that chat is older than this page, so an older chat service keeps
      // its update card even when the release check fails. Every other failed check offers no update: the
      // direction is unknown, so the error line and the Diagnostics row below are the diagnosis path.
      if (outOfDate === 'chat') {
        setResolution(resolveUpdate({ compatibility: compatibilityFor(installType, 'unknown'), installType, pageStale, updateNowAvailable: false }, 'settings'));
        setError('');
        setState('ready');
        return;
      }
      setResolution(null);
      setError(!connection.isConnected && connection.state?.status !== 'update_needed'
        ? 'Connect to Astrid before checking its release.'
        : 'Could not check Astrid update status. Check your connection and try again.');
      setState('error');
    }
  };

  useEffect(() => {
    if (isOpen) { void check(); void loadDiagnostics(); }
    // A fresh status is requested each time Settings opens; Check for updates invokes the same path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Status and diagnostics read the same producer-owned result. Refresh the
  // report when that result changes so the update log never shows the prior run.
  // A restarted Astrid (a new instance or release) has a new receipt too, so the report is read again.
  const operationKey = `${operation.status?.operation_id ?? ''}:${operation.status?.state ?? ''}:${operation.status?.result ?? ''}:${operation.health?.runtime_instance_id ?? ''}:${operation.releaseStatus?.release ?? ''}`;
  useEffect(() => {
    if (isOpen && (operation.status || operation.health)) void loadDiagnostics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, operationKey]);
  // An update run from a terminal that installed nothing restarts nothing; only its receipt changes. While the section
  // is open the report is read again now and then, so "didn't install anything" appears without a click.
  useEffect(() => {
    if (!isOpen) return undefined;
    const timer = window.setInterval(() => { void loadDiagnostics(); }, DIAGNOSTICS_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [isOpen]);
  const currentStatus = operation.releaseStatus ?? status;
  // The status being shown carries the Runtime identity it was read from, so the install type does not wait for the operation's health.
  const statusInstallType = currentStatus ? pageInstallType(currentStatus.managedBy, connection.managedByPinokio) : installType;
  const direction = currentStatus ? directionForStatus(currentStatus, statusInstallType) : 'unknown' satisfies UpdateDirection;
  const compatibility = compatibilityFor(statusInstallType, direction);
  // A status reason the installer status does not repeat (a local launcher's `source`) survives the operation's `undefined`.
  const currentResolution = currentStatus ? resolveUpdate({ ...currentStatus.resolution, versions: currentStatus.versions, pageStale, compatibility, installType: statusInstallType, updateNowAvailable: operation.available || statusInstallType === 'fully-local' && currentStatus.selfUpdate === true, selfUpdate: operation.status?.self_update ?? currentStatus.selfUpdate, updateReason: operation.updateReason ?? currentStatus.resolution.updateReason }, 'settings') : resolution;
  // Settings reads one vocabulary: the live status. The report contributes only a finished operation's outcome, and only
  // when the live status has none. Recovery and an idle Astrid ("none") are never a result line.
  const reportResult = diagnostics.match(/^Last update result: (.*)$/m)?.[1]?.trim();
  // A resolved reason (self-update-too-old) replaces the generic line the status would otherwise give.
  const operationResult = installerUpdateLine(operation.status, currentResolution?.updateReason);
  const reportLabel = installerOutcomeMessage(reportResult);
  const lastResult = operation.pending ? 'Update in progress. Checking its result…' : operation.error ? operation.error : operationResult ?? reportLabel;
  const operationMessage = operation.status && !operation.pending ? operationResult || null : null;
  const updateCard = currentResolution?.card === 'notice' || currentResolution?.card === 'update';
  const updateAvailable = (Boolean(currentStatus) || Boolean(compatibility)) && updateCard;
  // A degraded direct install repairs with the plain install line, which has no --update. A degraded local dev
  // workspace repairs by restarting its launcher, which owns both halves. A source checkout has no such line here.
  const services = operation.health?.services ?? [];
  // An available update already offers Update now and its command, so the repair row waits until none is offered.
  // A failed update already offers the plain install line in its actions, so the repair row does not repeat it.
  const localRepair = installType === 'fully-local';
  const repairNeeded = (installType === 'installer' || localRepair) && !updateAvailable && !installerUpdateFailed(operation) && (operation.health?.status === 'degraded' || services.some((service) => service.state === 'failed'));
  const repairCommand = localRepair ? LOCAL_REPAIR.command : detectPlatform() === 'windows' ? ASTRID_COMMANDS.windows : ASTRID_COMMANDS.macLinux;
  const repairTitle = localRepair ? LOCAL_REPAIR.title : ASTRID_STATUS_COPY.repairTitle;
  const repairDescription = localRepair ? LOCAL_REPAIR.description : ASTRID_STATUS_COPY.repairDescription;
  // An old Astrid with no newer release to name (a source checkout has none) is titled by its card instead.
  const releaseLine = currentStatus && (!compatibility || statusInstallType !== 'source' && currentStatus.servedRelease > currentStatus.release);
  const statusLine = (operation.updated && !operation.pending ? updatedLine(operation.updated, currentStatus?.versions) : null)
    || operationMessage
    || (state === 'checking' ? 'Checking for updates…'
      : state === 'error' ? error
        : currentResolution?.card === 'newer' ? currentResolution.body
          : outOfDate === 'runtime' && (direction === 'equal' || direction === 'unknown') && currentStatus ? 'Astrid versions differ and this page cannot connect. Download diagnostics under Diagnostics.'
          : updateAvailable && currentResolution?.updateReason === 'self-update-too-old' && currentResolution.title ? currentResolution.title
            // A source checkout has no release of its own, so its line is the card, never a version it cannot offer.
            : updateAvailable && currentResolution && isSourceCheckoutNotice(currentResolution) && currentResolution.title ? currentResolution.title
            : updateAvailable && currentStatus && releaseLine ? updateAvailableVersionLine(currentStatus.servedRelease, currentStatus.versions)
            : updateAvailable && currentResolution?.title ? currentResolution.title
            : currentStatus && currentStatus.installedReleaseKnown === false ? 'The installed release could not be read. Download diagnostics under Diagnostics.'
            : currentStatus ? `Astrid is up to date (${versionLabel(currentStatus.release, currentStatus.versions)})` : 'Astrid is up to date');
  // A plain release notice only restates the status line; a required or schema reason, or a Runtime's update reason, is the detail.
  const releaseNotice = currentResolution?.card === 'notice' && !currentResolution.updateReason;
  // A Runtime reason is already the status line, so its sentence is not repeated as the detail.
  const detail = state === 'ready' && currentResolution?.body && currentResolution.card !== 'newer' && !releaseNotice && currentResolution.body !== operationMessage ? currentResolution.body : null;
  // The reason sentence (the card body) is on screen when the detail or the status line shows it; its actions then do not repeat it.
  const bodyShown = Boolean(currentResolution?.body) && (detail === currentResolution?.body || statusLine === currentResolution?.body);
  // A card other than an update (reload, restart, error) names itself above its sentence; an update is the status line.
  const heading = state === 'ready' && currentResolution?.title && !updateCard ? currentResolution.title : null;
  const actionsFor = state === 'ready' && currentResolution && (currentResolution.card !== 'none' || operation.status?.state !== 'none') ? currentResolution : null;
  // Once the report is wanted (a download, or the detail opened) and Astrid could not give it.
  const diagnosticsFallback = diagnosticsError && (diagnosticsOpen || downloadTried);
  const logText = operation.status?.result && reportResult !== operation.status.result
    ? 'The latest log is not available in diagnostics yet. Check again.'
    // Current Runtimes label the log "Installer log (<file>, last 80 lines)"; older ones "Installer transaction log".
    : diagnostics.match(/(?:Installer transaction log|Installer log \([^)\n]*\)):\n([\s\S]*?)\n(?:Retained back-end copies|Program versions on disk):/)?.[1]?.trim() ?? '';
  // The installer's receipt from the last run (often a terminal run) that left Astrid behind: not updated, failed,
  // rolled back, out of disk space or two copies running. A failed in-app update already shows its own repair above.
  const lastRun = state === 'ready' && !installerUpdateFailed(operation) ? lastRunNotice(lastRunFromReport(diagnostics), currentStatus?.release, currentStatus?.servedRelease, currentStatus?.versions) : null;

  const appBuild = currentStatus?.app || APP_BUILD;

  return <SettingsSection id="settings-updates" title="Updates">
    <SettingsRow
      label={<p role="status" aria-live="polite">{statusLine}</p>}
      description={(heading || detail) && <>
        {heading && <p className="font-medium text-foreground">{heading}</p>}
        {detail && <p>{detail}</p>}
      </>}
      action={!updateAvailable && <Button type="button" variant="retro-secondary" size="retro-sm" onClick={() => void check()} disabled={state === 'checking'}>Check for updates</Button>}
    >
      {actionsFor && <UpdateResolutionActions resolution={actionsFor} operation={operation} context="settings" versions={currentStatus?.versions} reasonShown={Boolean(lastRun)} reasonLineShown={bodyShown} />}
      {lastResult && lastResult !== statusLine && <p className="text-muted-foreground">Last result: {lastResult}</p>}
    </SettingsRow>
    {lastRun && <SettingsRow
      label={<p className="font-medium text-foreground">{lastRun.title}</p>}
      description={lastRun.body}
    >
      <div className="space-y-2">
        <Button type="button" variant="retro-secondary" size="retro-sm" onClick={() => void downloadDiagnostics()}>Download diagnostics</Button>
        {lastRun.command === 'update' && statusInstallType !== 'pinokio' && <CopyCommandRow command={installCommand('update', undefined, false, runtimeOrigin() === '')} label="Copy command (try again)" copiedLabel={RUNTIME_CONNECTION_COPY.agent.commandCopied} />}
        {lastRun.command === 'repair' && <CopyCommandRow command={repairCommand} label="Copy repair command" copiedLabel={RUNTIME_CONNECTION_COPY.agent.commandCopied} />}
      </div>
    </SettingsRow>}
    {/* A receipt that asks for the repair command already offers it. */}
    {repairNeeded && lastRun?.command !== 'repair' && <SettingsRow
      label={<p className="font-medium text-foreground">{repairTitle}</p>}
      description={repairDescription}
    >
      <CopyCommandRow command={repairCommand} label={RUNTIME_CONNECTION_COPY.agent.commandCopy} copiedLabel={RUNTIME_CONNECTION_COPY.agent.commandCopied} />
    </SettingsRow>}
    <SettingsDisclosureRow
      label="Diagnostics"
      description="The app build and update log, and a report to share if something goes wrong."
      open={diagnosticsOpen}
      onOpenChange={setDiagnosticsOpen}
      action={<Button type="button" variant="retro-secondary" size="retro-sm" onClick={() => void downloadDiagnostics()}>Download diagnostics</Button>}
      notice={diagnosticsFallback && <DiagnosticsFallback className="space-y-2" />}
    >
      <dl className="space-y-1.5">
        {/* The status line names the installed release when Astrid is up to date; with an update it names the new one. */}
        {updateAvailable && currentStatus && <SettingsValue label="Installed" value={versionLabel(currentStatus.release, currentStatus.versions)} />}
        <SettingsValue label="App build" value={appBuild ? shortBuild(appBuild) : '—'} title={appBuild || undefined} />
      </dl>
      {logText && <SettingsDetail title="Update log">
        {operation.status?.log_path && <p className="mb-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{operation.status.log_path}</p>}
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-2 text-xs">{logText}</pre>
      </SettingsDetail>}
    </SettingsDisclosureRow>
  </SettingsSection>;
}
