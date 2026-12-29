import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  Puzzle,
  AlertTriangle,
  CheckCircle,
  XCircle,
  AlertCircle,
  Package,
  Code2,
  Shield,
  BadgeCheck,
  Download,
  Loader2,
  ArrowUpRight,
  RotateCcw,
  ChevronDown,
  ChevronRight,
  Link2,
  Unlink2,
  History,
  Clock,
  AlertOctagon,
  Settings2,
  Undo2,
  Save,
  ArrowRightLeft,
  Trash2,
  FileWarning,
} from "lucide-react";
import type { ExtensionsSectionProps, ExtensionDisplayInfo, DependencySummary, DegradedContributionInfo, LifecycleEventDisplayInfo, SettingsFieldInfo, MigrationSummaryDisplayInfo } from "../types";
import type { ExtensionReferenceReport, ExtensionReference, ReferenceKind } from "@/tools/video-editor/runtime/extensionReferenceReport";
import { packManagementRefusalReason, packManagementReview } from "@/integrations/runtime/client";
import type {
  PackManagementAvailability,
  PackManagementCancellation,
  PackManagementCommit,
  PackManagementChoices,
  PackManagementPack,
  PackManagementPreview,
  PackManagementReceipt,
  PackManagementSelection,
  PackManagementView,
} from "@/integrations/runtime/client";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Map status to an icon + colour class. */
function statusBadge(
  status: ExtensionDisplayInfo["status"],
): { icon: React.ReactNode; label: string; className: string } {
  switch (status) {
    case "active":
      return {
        icon: <CheckCircle className="h-3.5 w-3.5" />,
        label: "Active",
        className: "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300",
      };
    case "blocked":
      return {
        icon: <XCircle className="h-3.5 w-3.5" />,
        label: "Blocked",
        className: "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300",
      };
    case "degraded":
      return {
        icon: <AlertCircle className="h-3.5 w-3.5" />,
        label: "Degraded",
        className: "bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300",
      };
    case "disabled":
      return {
        icon: <AlertCircle className="h-3.5 w-3.5" />,
        label: "Disabled",
        className: "bg-gray-100 dark:bg-gray-700/50 text-gray-500 dark:text-gray-400",
      };
    case "error":
      return {
        icon: <XCircle className="h-3.5 w-3.5" />,
        label: "Error",
        className: "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300",
      };
  }
}

function sourceBadge(
  source: ExtensionDisplayInfo["source"],
): { icon: React.ReactNode; label: string } {
  switch (source) {
    case "local":
      return { icon: <Code2 className="h-3 w-3" />, label: "Workspace" };
    case "installed":
      return { icon: <Package className="h-3 w-3" />, label: "Installed" };
  }
}

/** Format an ISO timestamp to a short local string. */
function formatTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

/** Map lifecycle event kind to a compact label. */
function lifecycleEventLabel(kind: string): string {
  const labels: Record<string, string> = {
    install: "Installed",
    uninstall: "Uninstalled",
    enable: "Enabled",
    disable: "Disabled",
    load: "Loaded",
    unload: "Unloaded",
    activation_success: "Activated",
    activation_failure: "Activation failed",
    migration_start: "Migration started",
    migration_success: "Migration OK",
    migration_failure: "Migration failed",
    migration_reset: "Settings reset",
    integrity_pass: "Integrity OK",
    integrity_fail: "Integrity failed",
    dependency_blocked: "Dependency blocked",
    dependency_degraded: "Degraded",
    conflict_override_set: "Override set",
    conflict_override_cleared: "Override cleared",
  };
  return labels[kind] ?? kind;
}

/** Return a colour class for a lifecycle event kind. */
function lifecycleEventColor(kind: string, isFailure: boolean): string {
  if (isFailure) return "text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800/50";
  const successKinds = new Set([
    "install", "enable", "load", "activation_success", "migration_success",
    "integrity_pass", "conflict_override_set",
  ]);
  const warnKinds = new Set([
    "disable", "uninstall", "unload", "migration_start", "migration_reset",
    "dependency_degraded", "conflict_override_cleared",
  ]);
  if (successKinds.has(kind)) return "text-green-600 dark:text-green-400 bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800/50";
  if (warnKinds.has(kind)) return "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800/50";
  return "text-gray-600 dark:text-gray-400 bg-gray-50 dark:bg-gray-800/50 border-gray-200 dark:border-gray-700/50";
}


// ---------------------------------------------------------------------------
// Settings field editor (inline per-field)
// ---------------------------------------------------------------------------

interface SettingsFieldEditorProps {
  field: SettingsFieldInfo;
  extensionId: string;
  isSaving: boolean;
  onUpdateSettings?: (extensionId: string, key: string, value: unknown) => void | Promise<void>;
}

const SettingsFieldEditor: React.FC<SettingsFieldEditorProps> = ({
  field,
  extensionId,
  isSaving,
  onUpdateSettings,
}) => {
  const [editValue, setEditValue] = useState<string>(() => {
    if (field.type === 'json') {
      return JSON.stringify(field.currentValue, null, 2);
    }
    return String(field.currentValue ?? '');
  });
  const [isDirty, setIsDirty] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  // The "Saved" mark clears 1.5 s after a save resolves; the timer must not outlive the row.
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (savedTimerRef.current !== null) clearTimeout(savedTimerRef.current);
  }, []);

  // Update edit value if currentValue changes externally
  useEffect(() => {
    if (!isDirty) {
      if (field.type === 'json') {
        setEditValue(JSON.stringify(field.currentValue, null, 2));
      } else {
        setEditValue(String(field.currentValue ?? ''));
      }
    }
  }, [field.currentValue, field.type, isDirty]);

  const isResetToDefault = useCallback(() => {
    if (field.defaultValue === undefined) return false;
    return JSON.stringify(field.currentValue) !== JSON.stringify(field.defaultValue);
  }, [field.currentValue, field.defaultValue]);

  const parseValue = (raw: string): unknown => {
    switch (field.type) {
      case 'number': {
        const n = Number(raw);
        return Number.isNaN(n) ? field.currentValue : n;
      }
      case 'boolean':
        return raw === 'true';
      case 'json':
        try {
          return JSON.parse(raw);
        } catch {
          return field.currentValue;
        }
      default:
        return raw;
    }
  };

  const handleSave = async () => {
    if (!onUpdateSettings) return;
    const value = parseValue(editValue);
    setIsDirty(false);
    setHasSaved(true);
    await onUpdateSettings(extensionId, field.key, value);
    if (savedTimerRef.current !== null) clearTimeout(savedTimerRef.current);
    savedTimerRef.current = setTimeout(() => setHasSaved(false), 1500);
  };

  const handleReset = async () => {
    if (!onUpdateSettings || field.defaultValue === undefined) return;
    setIsDirty(false);
    setEditValue(field.type === 'json'
      ? JSON.stringify(field.defaultValue, null, 2)
      : String(field.defaultValue ?? ''));
    await onUpdateSettings(extensionId, field.key, field.defaultValue);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && field.type !== 'json') {
      e.preventDefault();
      handleSave();
    }
  };

  const handleChange = (val: string) => {
    setEditValue(val);
    setIsDirty(true);
    setHasSaved(false);
  };

  const defaultVal = field.defaultValue;
  const showReset = isResetToDefault() && onUpdateSettings;

  return (
    <div className="flex items-start gap-2 py-1 group">
      {/* Label */}
      <label
        className="text-[10px] font-medium text-muted-foreground w-28 flex-shrink-0 pt-1.5 truncate"
        title={field.description ?? field.key}
      >
        {field.label}
      </label>

      {/* Input */}
      <div className="flex-1 min-w-0">
        {field.type === 'boolean' ? (
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                const newVal = !field.currentValue;
                setEditValue(String(newVal));
                onUpdateSettings?.(extensionId, field.key, newVal);
              }}
              disabled={isSaving}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-offset-1 focus:ring-primary ${
                field.currentValue
                  ? 'bg-green-500 dark:bg-green-600'
                  : 'bg-gray-300 dark:bg-gray-600'
              } ${isSaving ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                  field.currentValue ? 'translate-x-[18px]' : 'translate-x-[3px]'
                }`}
              />
            </button>
            <span className="text-[10px] text-muted-foreground">
              {field.currentValue ? 'Enabled' : 'Disabled'}
            </span>
          </div>
        ) : field.type === 'json' ? (
          <div className="relative">
            <textarea
              ref={inputRef as React.Ref<HTMLTextAreaElement>}
              value={editValue}
              onChange={(e) => handleChange(e.target.value)}
              disabled={isSaving}
              rows={3}
              className="w-full text-[11px] font-mono bg-background border border-border rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary disabled:opacity-50 resize-y"
              spellCheck={false}
            />
            {isDirty && (
              <button
                onClick={handleSave}
                disabled={isSaving}
                className="absolute top-1 right-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-medium bg-primary/10 text-primary hover:bg-primary/20 transition-colors disabled:opacity-50"
              >
                {isSaving ? (
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                ) : (
                  <Save className="h-2.5 w-2.5" />
                )}
                Save
              </button>
            )}
            {hasSaved && (
              <span className="absolute top-1 right-1 text-[9px] text-green-600 dark:text-green-400 font-medium">
                <CheckCircle className="h-2.5 w-2.5 inline mr-0.5" />
                Saved
              </span>
            )}
          </div>
        ) : (
          <div className="relative">
            <input
              ref={inputRef as React.Ref<HTMLInputElement>}
              type={field.type === 'number' ? 'number' : 'text'}
              value={editValue}
              onChange={(e) => handleChange(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isSaving}
              className="w-full text-[11px] font-mono bg-background border border-border rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary disabled:opacity-50"
              spellCheck={false}
            />
            {isDirty && (
              <button
                onClick={handleSave}
                disabled={isSaving}
                className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-medium bg-primary/10 text-primary hover:bg-primary/20 transition-colors disabled:opacity-50"
              >
                {isSaving ? (
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                ) : (
                  <Save className="h-2.5 w-2.5" />
                )}
                Save
              </button>
            )}
            {hasSaved && !isDirty && (
              <span className="absolute right-1 top-1/2 -translate-y-1/2 text-[9px] text-green-600 dark:text-green-400 font-medium">
                <CheckCircle className="h-2.5 w-2.5 inline mr-0.5" />
                Saved
              </span>
            )}
          </div>
        )}
      </div>

      {/* Default value indicator + reset */}
      {defaultVal !== undefined && (
        <div className="flex items-center gap-1 flex-shrink-0 pt-1.5">
          {showReset && (
            <button
              onClick={handleReset}
              disabled={isSaving}
              className="text-[9px] text-muted-foreground hover:text-amber-600 dark:hover:text-amber-400 transition-colors disabled:opacity-50"
              title={`Reset to default: ${JSON.stringify(defaultVal)}`}
            >
              <Undo2 className="h-3 w-3" />
            </button>
          )}
          <span
            className="text-[9px] text-muted-foreground/50 cursor-help"
            title={`Default: ${JSON.stringify(defaultVal)}`}
          >
            default
          </span>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Migration summary panel (collapsible)
// ---------------------------------------------------------------------------

interface MigrationSummaryPanelProps {
  migration: MigrationSummaryDisplayInfo;
  extensionName: string;
}

const MigrationSummaryPanel: React.FC<MigrationSummaryPanelProps> = ({ migration }) => {
  const [expanded, setExpanded] = useState(false);

  const statusConfig = (status: MigrationSummaryDisplayInfo['status']) => {
    switch (status) {
      case 'up-to-date':
        return {
          icon: <CheckCircle className="h-3 w-3" />,
          label: 'Schema up-to-date',
          className: 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300 border-green-200 dark:border-green-800/50',
        };
      case 'migrated':
        return {
          icon: <CheckCircle className="h-3 w-3" />,
          label: 'Migrated',
          className: 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300 border-green-200 dark:border-green-800/50',
        };
      case 'no-migration':
        return {
          icon: <AlertCircle className="h-3 w-3" />,
          label: 'No migration needed',
          className: 'bg-gray-100 dark:bg-gray-700/50 text-gray-500 dark:text-gray-400 border-gray-200 dark:border-gray-700/50',
        };
      case 'migration-failed':
        return {
          icon: <XCircle className="h-3 w-3" />,
          label: 'Migration failed',
          className: 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800/50',
        };
      case 'migration-reset':
        return {
          icon: <AlertTriangle className="h-3 w-3" />,
          label: 'Settings reset to defaults',
          className: 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/50',
        };
    }
  };

  const status = statusConfig(migration.status);

  return (
    <div className="mt-2 pt-2 border-t border-border/30">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-1 text-[10px] font-medium text-muted-foreground hover:text-foreground transition-colors w-full text-left"
      >
        <ArrowRightLeft className="h-3 w-3 flex-shrink-0" />
        <span>Settings Migration</span>
        <span
          className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-medium ml-auto border ${status.className}`}
        >
          {status.icon}
          {status.label}
        </span>
        {expanded ? (
          <ChevronDown className="h-3 w-3 flex-shrink-0" />
        ) : (
          <ChevronRight className="h-3 w-3 flex-shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="mt-1.5 space-y-1.5 bg-muted/20 rounded p-2">
          {/* Version transition */}
          <div className="flex items-center gap-2 text-[10px]">
            <span className="px-1.5 py-0.5 rounded bg-muted font-mono text-[10px]">
              v{migration.oldSchemaVersion}
            </span>
            <ArrowRightLeft className="h-3 w-3 text-muted-foreground/50" />
            <span className="px-1.5 py-0.5 rounded bg-muted font-mono text-[10px]">
              v{migration.newSchemaVersion}
            </span>
            <span className="text-muted-foreground ml-auto">
              {migration.migrationTimestamp
                ? formatTimestamp(migration.migrationTimestamp)
                : '—'}
            </span>
          </div>

          {/* Message */}
          {migration.message && (
            <p className="text-[10px] text-muted-foreground">{migration.message}</p>
          )}

          {/* Reset indicator */}
          {migration.resetToDefaults && (
            <div className="flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-3 w-3" />
              Settings were reset to manifest defaults because no migration path was available.
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Settings editor panel (collapsible, per-extension)
// ---------------------------------------------------------------------------

interface SettingsEditorPanelProps {
  fields: readonly SettingsFieldInfo[];
  extensionId: string;
  extensionName: string;
  isSaving?: boolean;
  onUpdateSettings?: (extensionId: string, key: string, value: unknown) => void | Promise<void>;
}

const SettingsEditorPanel: React.FC<SettingsEditorPanelProps> = ({
  fields,
  extensionId,
  extensionName,
  isSaving = false,
  onUpdateSettings,
}) => {
  const [expanded, setExpanded] = useState(false);

  if (!fields || fields.length === 0) return null;

  return (
    <div className="mt-2 pt-2 border-t border-border/30">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-1 text-[10px] font-medium text-muted-foreground hover:text-foreground transition-colors w-full text-left"
      >
        <Settings2 className="h-3 w-3 flex-shrink-0" />
        <span>{`Settings (${fields.length} field${fields.length > 1 ? 's' : ''})`}</span>
        {expanded ? (
          <ChevronDown className="h-3 w-3 ml-auto" />
        ) : (
          <ChevronRight className="h-3 w-3 ml-auto" />
        )}
      </button>

      {expanded && (
        <div className="mt-1.5 space-y-0.5 bg-muted/20 rounded p-2 max-h-64 overflow-y-auto">
          {fields.map((field) => (
            <SettingsFieldEditor
              key={field.key}
              field={field}
              extensionId={extensionId}
              isSaving={isSaving}
              onUpdateSettings={onUpdateSettings}
            />
          ))}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Dependency badge (compact pill)
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Dependency badge (compact pill)
// ---------------------------------------------------------------------------

const DependencyBadge: React.FC<{ deps: DependencySummary }> = ({ deps }) => {
  const hasIssues = deps.missingRequiredCount > 0 || deps.versionMismatchCount > 0 || deps.inCycle;
  const isDegraded = deps.degraded && !hasIssues;

  let colorClass = "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300 border-green-200 dark:border-green-800/50";
  let icon = <Link2 className="h-3 w-3" />;

  if (hasIssues || deps.inCycle) {
    colorClass = "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800/50";
    icon = <Unlink2 className="h-3 w-3" />;
  } else if (isDegraded) {
    colorClass = "bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/50";
    icon = <AlertCircle className="h-3 w-3" />;
  }

  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium border ${colorClass}`}
      title={`${deps.totalCount} deps: ${deps.satisfiedCount} satisfied, ${deps.missingRequiredCount} missing required, ${deps.missingOptionalCount} missing optional, ${deps.versionMismatchCount} version mismatch${deps.degraded ? ', degraded' : ''}${deps.inCycle ? ', cycle' : ''}`}
    >
      {icon}
      {`${deps.totalCount}d`}
      {hasIssues && ` ✗${deps.missingRequiredCount + deps.versionMismatchCount + (deps.inCycle ? 1 : 0)}`}
      {isDegraded && !hasIssues && ` ⚠`}
    </span>
  );
};

// ---------------------------------------------------------------------------
// Compact lifecycle event log (collapsible)
// ---------------------------------------------------------------------------

interface LifecycleLogProps {
  events: readonly LifecycleEventDisplayInfo[];
  extensionName: string;
}

const LifecycleLog: React.FC<LifecycleLogProps> = ({ events, extensionName }) => {
  const [expanded, setExpanded] = useState(false);

  if (!events || events.length === 0) return null;

  const displayEvents = expanded ? events : events.slice(0, 3);
  const hiddenCount = events.length - displayEvents.length;

  return (
    <div className="mt-2 pt-2 border-t border-border/30">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-1 text-[10px] font-medium text-muted-foreground hover:text-foreground transition-colors w-full text-left"
      >
        <History className="h-3 w-3 flex-shrink-0" />
        <span>{`Lifecycle Events (${events.length})`}</span>
        {expanded ? (
          <ChevronDown className="h-3 w-3 ml-auto" />
        ) : (
          <ChevronRight className="h-3 w-3 ml-auto" />
        )}
      </button>

      {expanded && (
        <div className="mt-1.5 space-y-1 max-h-48 overflow-y-auto">
          {displayEvents.map((event, idx) => (
            <div
              key={`${event.kind}-${event.timestamp}-${idx}`}
              className={`flex items-start gap-1.5 text-[10px] rounded px-1.5 py-0.5 border ${lifecycleEventColor(event.kind, event.isFailure)}`}
            >
              <Clock className="h-2.5 w-2.5 mt-0.5 flex-shrink-0" />
              <div className="min-w-0 flex-1">
                <span className="font-medium">{lifecycleEventLabel(event.kind)}</span>
                <span className="text-muted-foreground ml-1">
                  {formatTimestamp(event.timestamp)}
                </span>
                {event.message && (
                  <span className="block text-[9px] opacity-70 truncate" title={event.message}>
                    {event.message}
                  </span>
                )}
              </div>
            </div>
          ))}
          {hiddenCount > 0 && !expanded && (
            <div className="text-[10px] text-muted-foreground text-center">
              +{hiddenCount} more
            </div>
          )}
        </div>
      )}

      {!expanded && (
        <div className="mt-1 space-y-0.5">
          {displayEvents.map((event, idx) => (
            <div
              key={`collapsed-${event.kind}-${event.timestamp}-${idx}`}
              className="flex items-center gap-1 text-[9px] text-muted-foreground truncate"
            >
              <span className={`inline-block w-1 h-1 rounded-full flex-shrink-0 ${
                event.isFailure ? "bg-red-500" :
                event.kind.includes("fail") || event.kind.includes("blocked") ? "bg-red-400" :
                event.kind.includes("success") || event.kind === "install" || event.kind === "enable" || event.kind === "activation_success" ? "bg-green-500" :
                "bg-amber-400"
              }`} />
              <span className="font-medium">{lifecycleEventLabel(event.kind)}</span>
              <span className="opacity-50">{formatTimestamp(event.timestamp)}</span>
            </div>
          ))}
          {hiddenCount > 0 && (
            <div className="text-[9px] text-muted-foreground pl-3">
              +{hiddenCount} more events
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Degraded contribution inventory (collapsible)
// ---------------------------------------------------------------------------

interface DegradedInventoryProps {
  contributions: readonly DegradedContributionInfo[];
  extensionName: string;
}

const DegradedInventory: React.FC<DegradedInventoryProps> = ({ contributions }) => {
  const [expanded, setExpanded] = useState(false);

  if (!contributions || contributions.length === 0) return null;

  return (
    <div className="mt-1.5 pt-1.5 border-t border-border/20">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-1 text-[10px] font-medium text-amber-600 dark:text-amber-400 hover:text-amber-700 dark:hover:text-amber-300 transition-colors w-full text-left"
      >
        <AlertOctagon className="h-3 w-3 flex-shrink-0" />
        <span>{`${contributions.length} degraded contribution${contributions.length > 1 ? "s" : ""}`}</span>
        {expanded ? (
          <ChevronDown className="h-3 w-3 ml-auto" />
        ) : (
          <ChevronRight className="h-3 w-3 ml-auto" />
        )}
      </button>

      {expanded && (
        <div className="mt-1 space-y-0.5">
          {contributions.map((c, idx) => (
            <div
              key={`${c.contributionId}-${idx}`}
              className="flex items-start gap-1.5 text-[10px] rounded px-1.5 py-0.5 bg-amber-50 dark:bg-amber-900/10 border border-amber-200/50 dark:border-amber-800/30 text-amber-700 dark:text-amber-300"
            >
              <AlertCircle className="h-2.5 w-2.5 mt-0.5 flex-shrink-0" />
              <div className="min-w-0 flex-1">
                <span className="font-mono font-medium">{c.contributionId}</span>
                <span className="text-amber-600/70 dark:text-amber-400/70 ml-1">
                  via {c.dependencyId}
                </span>
                <span className="block text-[9px] opacity-70">{c.reason}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Aggregate lifecycle event log (section-level, collapsible)
// ---------------------------------------------------------------------------

interface AggregateLifecycleLogProps {
  events: readonly (LifecycleEventDisplayInfo & { extensionId: string; extensionName: string })[];
}

const AggregateLifecycleLog: React.FC<AggregateLifecycleLogProps> = ({ events }) => {
  const [expanded, setExpanded] = useState(false);

  if (!events || events.length === 0) return null;

  const displayEvents = expanded ? events : events.slice(0, 5);
  const hiddenCount = events.length - displayEvents.length;
  const failureCount = events.filter((e) => e.isFailure).length;

  return (
    <div className="border border-border/40 rounded-lg p-3 space-y-2">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors w-full text-left"
      >
        <History className="h-3.5 w-3.5 flex-shrink-0" />
        <span>{`Event Log (${events.length} events${failureCount > 0 ? `, ${failureCount} failure${failureCount > 1 ? 's' : ''}` : ''})`}</span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 ml-auto" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 ml-auto" />
        )}
      </button>

      {expanded && (
        <div className="space-y-1 max-h-64 overflow-y-auto">
          {displayEvents.map((event, idx) => (
            <div
              key={`agg-${event.extensionId}-${event.kind}-${event.timestamp}-${idx}`}
              className={`flex items-start gap-1.5 text-[10px] rounded px-1.5 py-0.5 border ${lifecycleEventColor(event.kind, event.isFailure)}`}
            >
              <Clock className="h-2.5 w-2.5 mt-0.5 flex-shrink-0" />
              <div className="min-w-0 flex-1">
                <span className="font-medium">{event.extensionName}</span>
                <span className="ml-1">{lifecycleEventLabel(event.kind)}</span>
                <span className="text-muted-foreground ml-1">
                  {formatTimestamp(event.timestamp)}
                </span>
                {event.message && (
                  <span className="block text-[9px] opacity-70 truncate" title={event.message}>
                    {event.message}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {!expanded && (
        <div className="space-y-0.5">
          {displayEvents.map((event, idx) => (
            <div
              key={`agg-collapsed-${event.extensionId}-${event.kind}-${event.timestamp}-${idx}`}
              className="flex items-center gap-1 text-[9px] text-muted-foreground truncate"
            >
              <span className={`inline-block w-1 h-1 rounded-full flex-shrink-0 ${
                event.isFailure ? "bg-red-500" :
                event.kind.includes("fail") || event.kind.includes("blocked") ? "bg-red-400" :
                event.kind.includes("success") || event.kind === "install" || event.kind === "enable" || event.kind === "activation_success" ? "bg-green-500" :
                "bg-amber-400"
              }`} />
              <span className="font-medium">{event.extensionName}</span>
              <span>{lifecycleEventLabel(event.kind)}</span>
              <span className="opacity-50">{formatTimestamp(event.timestamp)}</span>
            </div>
          ))}
          {hiddenCount > 0 && (
            <div className="text-[9px] text-muted-foreground pl-3">
              +{hiddenCount} more events
            </div>
          )}
        </div>
      )}
    </div>
  );
};


// ---------------------------------------------------------------------------
// Reference kind label helper
// ---------------------------------------------------------------------------

/** Map reference kind to a human-readable label. */
function referenceKindLabel(kind: ReferenceKind): string {
  const labels: Record<ReferenceKind, string> = {
    'contribution': 'Contribution',
    'effect': 'Effect',
    'transition': 'Transition',
    'shader': 'Shader',
    'clip-type': 'Clip Type',
    'agent-tool': 'Agent Tool',
    'live-data-source': 'Live Data Source',
    'settings': 'Settings',
    'lock-entry': 'Lock Entry',
    'other': 'Other',
  };
  return labels[kind] ?? kind;
}

// ---------------------------------------------------------------------------
// Uninstall reference report panel (collapsible, per-extension)
// ---------------------------------------------------------------------------

interface UninstallReferenceReportPanelProps {
  report: ExtensionReferenceReport;
  extensionName: string;
  isUninstalling?: boolean;
  onConfirmUninstall?: (extensionId: string) => void | Promise<void>;
  onCancel?: () => void;
}

const UninstallReferenceReportPanel: React.FC<UninstallReferenceReportPanelProps> = ({
  report,
  extensionName,
  isUninstalling = false,
  onConfirmUninstall,
  onCancel,
}) => {
  const [expandedRefs, setExpandedRefs] = useState<Set<string>>(new Set());
  const [showConfirm, setShowConfirm] = useState(false);

  const toggleKind = (kind: string) => {
    setExpandedRefs((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  };

  const kindEntries = Object.entries(report.referencesByKind).filter(
    ([, refs]) => refs.length > 0,
  ) as [ReferenceKind, readonly ExtensionReference[]][];

  if (!report.hasReferences) {
    return (
      <div className="mt-3 p-3 border border-border/40 rounded-lg bg-muted/10 space-y-2">
        <div className="flex items-center gap-2">
          <CheckCircle className="h-4 w-4 text-green-500" />
          <span className="text-sm font-medium text-green-700 dark:text-green-300">
            No project references found
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          Extension "{extensionName}" can be safely uninstalled. No project references
          will be orphaned.
        </p>
        <div className="flex items-center gap-2 pt-1">
          {!showConfirm ? (
            <button
              onClick={() => setShowConfirm(true)}
              disabled={isUninstalling}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-red-600 hover:bg-red-700 text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isUninstalling ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              Uninstall Extension
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                onClick={() => onConfirmUninstall?.(report.extensionId)}
                disabled={isUninstalling}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-red-600 hover:bg-red-700 text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isUninstalling ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                Confirm Uninstall
              </button>
              <button
                onClick={() => {
                  setShowConfirm(false);
                  onCancel?.();
                }}
                disabled={isUninstalling}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-border bg-background hover:bg-muted text-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mt-3 p-3 border border-red-200 dark:border-red-800/50 rounded-lg bg-red-50/30 dark:bg-red-900/10 space-y-2">
      {/* Warning header */}
      <div className="flex items-start gap-2">
        <FileWarning className="h-4 w-4 text-red-500 flex-shrink-0 mt-0.5" />
        <div>
          <span className="text-sm font-medium text-red-700 dark:text-red-300">
            {report.totalReferenceCount} project reference{report.totalReferenceCount > 1 ? 's' : ''} found
          </span>
          <p className="text-xs text-red-600/80 dark:text-red-400/80 mt-0.5">
            Uninstalling "{extensionName}" will orphan these references.
            Timeline data will be preserved — orphaned references become diagnostics
            until manually resolved.
          </p>
        </div>
      </div>

      {/* Reference breakdown by kind */}
      <div className="space-y-1">
        {kindEntries.map(([kind, refs]) => (
          <div key={kind}>
            <button
              onClick={() => toggleKind(kind)}
              className="flex items-center gap-1.5 text-[10px] font-medium text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 transition-colors w-full text-left"
            >
              {expandedRefs.has(kind) ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
              <span>{referenceKindLabel(kind)}</span>
              <span className="text-red-400/80 dark:text-red-500/80">
                ({refs.length})
              </span>
            </button>
            {expandedRefs.has(kind) && (
              <div className="mt-0.5 ml-4 space-y-0.5">
                {refs.slice(0, 20).map((ref, idx) => (
                  <div
                    key={`${ref.referenceId}-${idx}`}
                    className="text-[9px] text-muted-foreground truncate pl-2 border-l-2 border-red-200 dark:border-red-800/30"
                    title={ref.label}
                  >
                    <span className="font-mono">{ref.referenceId}</span>
                    <span className="opacity-50 ml-1">in {ref.location}</span>
                  </div>
                ))}
                {refs.length > 20 && (
                  <div className="text-[9px] text-muted-foreground pl-2">
                    +{refs.length - 20} more
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {!report.scanIsComplete && (
        <div className="flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400">
          <AlertCircle className="h-3 w-3" />
          Reference scan is incomplete — additional references may exist.
        </div>
      )}

      <div className="flex items-center gap-2 pt-1">
        {!showConfirm ? (
          <button
            onClick={() => setShowConfirm(true)}
            disabled={isUninstalling}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-red-600 hover:bg-red-700 text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isUninstalling ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
            Uninstall Anyway
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <button
              onClick={() => onConfirmUninstall?.(report.extensionId)}
              disabled={isUninstalling}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-red-600 hover:bg-red-700 text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isUninstalling ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              Confirm — Orphan References
            </button>
            <button
              onClick={() => {
                setShowConfirm(false);
                onCancel?.();
              }}
              disabled={isUninstalling}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-border bg-background hover:bg-muted text-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Extension row
// ---------------------------------------------------------------------------

interface ExtensionRowProps {
  ext: ExtensionDisplayInfo;
  isMobile: boolean;
  onToggleEnable?: (extensionId: string, enabled: boolean) => void | Promise<void>;
  isPerformingAction?: boolean;
  onUseLocalSource?: (extensionId: string) => void | Promise<void>;
  onRevertToInstalled?: (extensionId: string) => void | Promise<void>;
  onUpdateSettings?: (extensionId: string, key: string, value: unknown) => void | Promise<void>;
  isSavingSettings?: boolean;
  onUninstallExtension?: (extensionId: string) => void | Promise<void>;
  pendingUninstallReport?: ExtensionReferenceReport | null;
  isUninstalling?: boolean;
}

const ExtensionRow: React.FC<ExtensionRowProps> = ({ ext, isMobile, onToggleEnable, isPerformingAction, onUseLocalSource, onRevertToInstalled, onUpdateSettings, isSavingSettings, onUninstallExtension, pendingUninstallReport, isUninstalling }) => {
  const status = statusBadge(ext.status);
  const source = sourceBadge(ext.source);

  return (
    <div
      className={`${
        isMobile ? "p-3 space-y-2" : "p-4"
      } bg-muted/30 rounded-lg space-y-2 border border-transparent hover:border-border/40 transition-colors`}
    >
      {/* Header: name, version, status */}
      <div
        className={`flex ${
          isMobile ? "flex-col gap-2" : "items-center justify-between gap-4"
        }`}
      >
        {/* Left side: icon + name + version */}
        <div className="flex items-center gap-2 min-w-0">
          <Puzzle className="h-4 w-4 text-muted-foreground flex-shrink-0" />
          <span className="font-medium truncate">{ext.name}</span>
          <span className="text-xs text-muted-foreground flex-shrink-0">
            v{ext.version}
          </span>
          {/* Dependency badge */}
          {ext.dependencies && ext.dependencies.totalCount > 0 && (
            <DependencyBadge deps={ext.dependencies} />
          )}
          {ext.trustWarning && (
            <span
              title={ext.trustWarningReason ?? "Publisher or license information is missing"}
              className="inline-flex"
            >
              <Shield
                className="h-3.5 w-3.5 text-amber-500 flex-shrink-0"
                aria-label="Extension trust warning"
              />
            </span>
          )}
        </div>

        {/* Right side: source + status badges */}
        <div
          className={`flex items-center gap-2 ${
            isMobile ? "flex-wrap" : "flex-shrink-0"
          }`}
        >
          {/* Source badge */}
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300">
            {source.icon}
            {source.label}
          </span>

          {/* Trusted Local Code badge */}
          {ext.trustedLocalCode && ext.source === 'installed' && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300">
              <BadgeCheck className="h-3 w-3" />
              Trusted Local Code
            </span>
          )}

          {/* Status badge */}
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${status.className}`}
          >
            {status.icon}
            {status.label}
          </span>
        </div>
      </div>

      {/* Details row */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {/* Extension ID */}
        <span className="font-mono text-[10px] opacity-60">{ext.extensionId}</span>

        {/* Publisher */}
        {ext.publisher && <span>Publisher: {ext.publisher}</span>}
        {!ext.publisher && ext.source === "installed" && (
          <span className="text-amber-600 dark:text-amber-400 flex items-center gap-1">
            <AlertTriangle className="h-3 w-3" />
            Unverified publisher
          </span>
        )}

        {/* License */}
        {ext.license && <span>License: {ext.license}</span>}
        {!ext.license && ext.source === "installed" && (
          <span className="text-amber-600 dark:text-amber-400 flex items-center gap-1">
            <AlertTriangle className="h-3 w-3" />
            No license
          </span>
        )}

        {/* Diagnostics count */}
        {ext.diagnosticsCount > 0 && (
          <span className="text-amber-600 dark:text-amber-400 flex items-center gap-1">
            <AlertTriangle className="h-3 w-3" />
            {ext.diagnosticsCount} diagnostic{ext.diagnosticsCount > 1 ? "s" : ""}
          </span>
        )}

        {/* Conflict state */}
        {ext.hasConflict && (
          <span className="text-purple-600 dark:text-purple-400 flex items-center gap-1">
            <AlertCircle className="h-3 w-3" />
            Conflict: {ext.conflictStrategy ?? "unknown"}
          </span>
        )}
      </div>

      {/* Enabled state toggle (read-only) */}
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span>Enabled:</span>
        <span
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium ${
            ext.enabled
              ? "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300"
              : "bg-gray-100 dark:bg-gray-700/50 text-gray-500 dark:text-gray-400"
          }`}
        >
          {ext.enabled ? (
            <CheckCircle className="h-3 w-3" />
          ) : (
            <XCircle className="h-3 w-3" />
          )}
          {ext.enabled ? "Yes" : "No"}
        </span>
      </div>

      {/* Degraded contribution inventory */}
      <DegradedInventory
        contributions={ext.degradedContributions ?? []}
        extensionName={ext.name}
      />

      {/* Lifecycle event log */}
      <LifecycleLog
        events={ext.lifecycleEvents ?? []}
        extensionName={ext.name}
      />

      {/* Settings editor panel */}
      {ext.settingsFields && ext.settingsFields.length > 0 && (
        <SettingsEditorPanel
          fields={ext.settingsFields}
          extensionId={ext.extensionId}
          extensionName={ext.name}
          isSaving={isSavingSettings}
          onUpdateSettings={onUpdateSettings}
        />
      )}

      {/* Migration summary panel */}
      {ext.migrationSummary && (
        <MigrationSummaryPanel
          migration={ext.migrationSummary}
          extensionName={ext.name}
        />
      )}

      {/* Action buttons */}
      {onToggleEnable && (
        <div className="flex items-center gap-2 pt-1">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onToggleEnable(ext.extensionId, !ext.enabled);
            }}
            disabled={isPerformingAction}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors border ${
              ext.enabled
                ? "border-red-200 dark:border-red-800/50 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/40"
                : "border-green-200 dark:border-green-800/50 bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300 hover:bg-green-100 dark:hover:bg-green-900/40"
            } disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            {isPerformingAction ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : ext.enabled ? (
              <XCircle className="h-3 w-3" />
            ) : (
              <CheckCircle className="h-3 w-3" />
            )}
            {ext.enabled ? "Disable" : "Enable"}
          </button>
        </div>
      )}
      {/* Conflict override actions */}
      {ext.hasConflict && (
        <div className="flex items-center gap-2 pt-1">
          {ext.conflictWinner !== "local" && onUseLocalSource && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onUseLocalSource(ext.extensionId);
              }}
              disabled={isPerformingAction}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors border border-purple-200 dark:border-purple-800/50 bg-purple-50 dark:bg-purple-900/20 text-purple-700 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-900/40 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isPerformingAction ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <ArrowUpRight className="h-3 w-3" />
              )}
              Use Local Source
            </button>
          )}
          {ext.conflictWinner === "local" && onRevertToInstalled && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onRevertToInstalled(ext.extensionId);
              }}
              disabled={isPerformingAction}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors border border-blue-200 dark:border-blue-800/50 bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/40 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isPerformingAction ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RotateCcw className="h-3 w-3" />
              )}
              Revert to Installed
            </button>
          )}
        </div>
      )}

      {/* Uninstall button (only for installed extensions) */}
      {ext.source === 'installed' && onUninstallExtension && (
        <div className="flex items-center gap-2 pt-1">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onUninstallExtension(ext.extensionId);
            }}
            disabled={isPerformingAction || isUninstalling}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors border border-red-200 dark:border-red-800/50 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/40 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isUninstalling ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Trash2 className="h-3 w-3" />
            )}
            Uninstall
          </button>
        </div>
      )}

      {/* Pending uninstall reference report */}
      {pendingUninstallReport && pendingUninstallReport.extensionId === ext.extensionId && (
        <UninstallReferenceReportPanel
          report={pendingUninstallReport}
          extensionName={ext.name}
          isUninstalling={isUninstalling}
          onConfirmUninstall={onUninstallExtension}
          onCancel={() => {
            // Cancel uninstall - call with empty to indicate cancel
            onUninstallExtension?.('');
          }}
        />
      )}

      {/* Description */}
      {ext.description && (
        <p className="text-xs text-muted-foreground line-clamp-2">
          {ext.description}
        </p>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------

const ExtensionsSection: React.FC<ExtensionsSectionProps> = ({
  isMobile,
  extensions,
  isLoading = false,
  onEnableExtension,
  onDisableExtension,
  onInstallExtension,
  isPerformingAction = false,
  onUseLocalSource,
  onRevertToInstalled,
  allLifecycleEvents,
  onUpdateSettings,
  isSavingSettings = false,
  onUninstallExtension,
  pendingUninstallReport,
  isUninstalling = false,
}) => {
  const list = extensions ?? [];

  // Build a combined toggle handler from enable/disable callbacks
  const onToggleEnableForSection =
    onEnableExtension || onDisableExtension
      ? async (extensionId: string, enabled: boolean) => {
          if (enabled && onEnableExtension) {
            await onEnableExtension(extensionId);
          } else if (!enabled && onDisableExtension) {
            await onDisableExtension(extensionId);
          }
        }
      : undefined;

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-sm font-medium text-muted-foreground mb-3">
          Extensions
        </h3>

        {isLoading ? (
          <div className="space-y-3">
            {[1, 2].map((i) => (
              <div
                key={i}
                className={`${
                  isMobile ? "p-3" : "p-4"
                } bg-muted/30 rounded-lg space-y-2 animate-pulse`}
              >
                <div className="flex items-center gap-2">
                  <div className="h-4 w-4 bg-muted rounded" />
                  <div className="h-4 w-32 bg-muted rounded" />
                  <div className="h-3 w-16 bg-muted rounded" />
                </div>
                <div className="h-3 w-48 bg-muted rounded" />
              </div>
            ))}
          </div>
        ) : list.length === 0 ? (
          <div
            className={`${
              isMobile ? "p-6" : "p-8"
            } bg-muted/20 rounded-lg text-center space-y-2`}
          >
            <Puzzle className="h-8 w-8 text-muted-foreground/40 mx-auto" />
            <p className="text-sm text-muted-foreground">
              No extensions configured
            </p>
            <p className="text-xs text-muted-foreground/60 max-w-xs mx-auto">
              Extensions from the video editor workspace and installed packs will
              appear here. Enable the video editor with extensions to see their
              status and diagnostics.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Summary bar */}
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground px-1">
              <span>
                {list.length} extension{list.length > 1 ? "s" : ""}
              </span>
              {list.some((e) => e.source === "local") && (
                <span className="flex items-center gap-1">
                  <Code2 className="h-3 w-3" />
                  {list.filter((e) => e.source === "local").length} workspace
                </span>
              )}
              {list.some((e) => e.source === "installed") && (
                <span className="flex items-center gap-1">
                  <Package className="h-3 w-3" />
                  {list.filter((e) => e.source === "installed").length} installed
                </span>
              )}
              {list.some((e) => !e.enabled) && (
                <span className="flex items-center gap-1 text-gray-500">
                  <XCircle className="h-3 w-3" />
                  {list.filter((e) => !e.enabled).length} disabled
                </span>
              )}
              {list.some((e) => e.trustWarning) && (
                <span className="flex items-center gap-1 text-amber-500">
                  <Shield className="h-3 w-3" />
                  {list.filter((e) => e.trustWarning).length} untrusted
                </span>
              )}
              {list.some((e) => e.dependencies?.degraded) && (
                <span className="flex items-center gap-1 text-amber-500">
                  <AlertCircle className="h-3 w-3" />
                  {list.filter((e) => e.dependencies?.degraded).length} degraded
                </span>
              )}
              {list.some((e) => e.dependencies?.inCycle || (e.dependencies && e.dependencies.missingRequiredCount > 0)) && (
                <span className="flex items-center gap-1 text-red-500">
                  <XCircle className="h-3 w-3" />
                  {list.filter((e) => e.dependencies?.inCycle || (e.dependencies && e.dependencies.missingRequiredCount > 0)).length} blocked
                </span>
              )}
            </div>

            {/* Extension rows */}
            {list.map((ext) => (
              <ExtensionRow
                key={ext.extensionId}
                ext={ext}
                isMobile={isMobile}
                onToggleEnable={onToggleEnableForSection}
                isPerformingAction={isPerformingAction}
                onUseLocalSource={onUseLocalSource}
                onRevertToInstalled={onRevertToInstalled}
                onUpdateSettings={onUpdateSettings}
                isSavingSettings={isSavingSettings}
                onUninstallExtension={onUninstallExtension}
                pendingUninstallReport={pendingUninstallReport}
                isUninstalling={isUninstalling}
              />
            ))}
          </div>
        )}
      </div>

      {/* Aggregate lifecycle event log */}
      <AggregateLifecycleLog events={allLifecycleEvents ?? []} />

      {/* Install trusted local pack */}
      {onInstallExtension && (
        <div className="border border-dashed border-emerald-300 dark:border-emerald-700 rounded-lg p-4 space-y-3">
          <div className="flex items-center gap-2">
            <BadgeCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <span className="text-sm font-medium text-emerald-700 dark:text-emerald-300">
              Trusted Local Pack Installation
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            Install a trusted local/test-provided extension pack. These packs
            are sourced from the local development environment and are labeled
            as trusted local code.
          </p>
          <button
            onClick={onInstallExtension}
            disabled={isPerformingAction}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isPerformingAction ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            Install Trusted Local Pack
          </button>
        </div>
      )}

      {/* Trust / security note */}
      {list.length > 0 && (
        <div className="text-xs text-muted-foreground bg-muted/20 rounded-lg p-3 space-y-1">
          <p className="flex items-center gap-1 font-medium text-muted-foreground">
            <Shield className="h-3.5 w-3.5" />
            Trust &amp; Security
          </p>
          <p>
            Installed extensions marked with{" "}
            <Shield className="h-3 w-3 inline text-amber-500" /> are missing
            publisher or license information. Exercise caution when enabling
            untrusted extensions. Extensions labeled{" "}
            <BadgeCheck className="h-3 w-3 inline text-emerald-500" /> Trusted
            Local Code come from the local development environment.
          </p>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Pack management (PK-3)
//
// The same companion choices the CLI (PK-2) and the Agent (PK-9) offer, shown
// in App Settings: the PK-1 relationship view grouped into its callers and
// extensions, the shared preview impact and consent. Trusted-local installation
// stays its own control above; this section never installs local code.
// ---------------------------------------------------------------------------

/** The pack-management v1 door PK-9-app exposes; `AstridRuntimeClient` satisfies it. */
export interface PackManagementClient {
  packManagementAvailability(): Promise<PackManagementAvailability>;
  readPackManagementView(): Promise<PackManagementView>;
  readPackManagementChoices(): Promise<PackManagementChoices>;
  previewPackManagement(selection: PackManagementSelection): Promise<PackManagementPreview>;
  commitPackManagement(commit: PackManagementCommit): Promise<PackManagementReceipt>;
  cancelPackManagement(attemptId: string): Promise<PackManagementCancellation>;
}

export interface PackManagementSectionProps {
  isMobile: boolean;
  /** Settings open: the view is read once per open, like the Updates section. */
  isOpen: boolean;
  client: PackManagementClient;
}

type PackLoadState = "idle" | "loading" | "ready" | "error";

/** Render one unknown PK-1 field (origin, source, commit, digest) without inventing a shape. */
function packField(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

/**
 * A labelled list of relationship targets, one line per target. A line carrying a state shows
 * it as the Runtime reported it; any state other than "active" is called out.
 */
const RelationList: React.FC<{
  label: string;
  items: ReadonlyArray<{ key: string; text: string; state?: string }>;
}> = ({ label, items }) =>
  items.length === 0 ? null : (
    <div className="w-full">
      <span className="font-medium">{label}:</span>
      <ul className="ml-4 list-disc">
        {items.map((item) => (
          <li
            key={item.key}
            className={item.state !== undefined && item.state !== "active" ? "text-amber-600 dark:text-amber-400" : undefined}
          >
            {item.text}
          </li>
        ))}
      </ul>
    </div>
  );


/** Inventory includes roots and unrelated packs. Only the staged offer is selectable. */
const PackRow: React.FC<{
  pack: PackManagementPack;
  isMobile: boolean;
}> = ({ pack, isMobile }) => (
  <div
    className={`${
      isMobile ? "p-3" : "p-4"
    } space-y-2 rounded-lg border border-transparent bg-muted/30 hover:border-border/40`}
  >
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <Package className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
        <span className="truncate font-medium">{pack.pack_id}</span>
      </div>
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
          pack.installed
            ? "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300"
            : "bg-gray-100 dark:bg-gray-700/50 text-gray-500 dark:text-gray-400"
        }`}
      >
        {pack.installed ? <CheckCircle className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
        {pack.installed ? "Installed" : "Not installed"}
      </span>
    </div>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span>Source: {packField(pack.source)}</span>
      <span>Commit: {packField(pack.commit)}</span>
      <span>Digest: {packField(pack.digest)}</span>
      {pack.public_entries.length > 0 && (
        <span>
          Entries:{" "}
          {pack.public_entries
            .map((entry) => `${entry.id} (${entry.active ? "active" : "inactive"})`)
            .join(", ")}
        </span>
      )}
      {pack.requires.length > 0 && (
        <span className="flex items-center gap-1">
          <Link2 className="h-3 w-3" />
          Requires: {pack.requires.join(", ")}
        </span>
      )}
      {pack.required_by.length > 0 && (
        <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
          <Unlink2 className="h-3 w-3" />
          Required by: {pack.required_by.join(", ")}
        </span>
      )}
      <RelationList
        label="Recommends"
        items={pack.recommends.map((id) => ({ key: id, text: id }))}
      />
      <RelationList
        label="Recommended by"
        items={pack.recommended_by.map((id) => ({ key: id, text: id }))}
      />
      <RelationList
        label="Extends"
        items={pack.extends.map((edge) => ({
          key: `${edge.point}:${edge.contribution}:${edge.key}`,
          text: `${edge.owner ?? "unowned"} · ${edge.point} · ${edge.contribution} (${edge.state})`,
          state: edge.state,
        }))}
      />
      <RelationList
        label="Extended by"
        items={pack.extended_by.map((edge) => ({
          key: `${edge.pack_id}:${edge.point}:${edge.contribution}:${edge.key}`,
          text: `${edge.pack_id} · ${edge.point} · ${edge.contribution} (${edge.state})`,
          state: edge.state,
        }))}
      />
      <RelationList
        label="Calls"
        items={pack.calls.map((call) => ({
          key: `${call.host}:${call.entry}:${call.operation}:${call.version}`,
          text: `${call.host}/${call.entry} ${call.operation} v${call.version}${call.summary ? ` — ${call.summary}` : ""}`,
        }))}
      />
      <RelationList
        label="Used by"
        items={pack.used_by.map((use) => ({
          key: `${use.pack_id}:${use.host}:${use.entry}:${use.operation}:${use.version}`,
          text: `${use.pack_id} → ${use.host}/${use.entry} ${use.operation} v${use.version}`,
        }))}
      />
    </div>
  </div>
);

const UNRESOLVED_COMMIT_KEY = "astrid.packManagement.unresolvedCommit";
const ATTEMPT_ID_PATTERN = /^[0-9a-f]{32}$/;

/** A fresh attempt id: 128 random bits as 32 lowercase hex digits, minted once per consent. */
function newAttemptId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** The exact commit whose outcome is unknown, or null when none is retained or the record is malformed. */
function loadUnresolvedCommit(): PackManagementCommit | null {
  try {
    const raw = window.localStorage.getItem(UNRESOLVED_COMMIT_KEY);
    if (raw === null) return null;
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    const restored = value?.restored === undefined ? [] : value.restored;
    const identities = value?.identities as Record<string, unknown> | undefined;
    if (
      !value
      || typeof value.attemptId !== "string" || !ATTEMPT_ID_PATTERN.test(value.attemptId)
      || !Number.isSafeInteger(value.revision)
      || !isStringList(value.selected) || !isStringList(value.declined)
      || !identities || typeof identities !== "object" || Array.isArray(identities)
      || !Object.values(identities).every((identity) => typeof identity === "string")
      || !isStringList(restored)
    ) {
      return null;
    }
    const ids = [...value.selected, ...value.declined, ...restored];
    if (new Set(ids).size !== ids.length || ids.length !== Object.keys(identities).length
      || !ids.every(id => Object.prototype.hasOwnProperty.call(identities, id))) return null;
    return {
      ...(restored.length ? { restored } : {}),
      revision: value.revision as number,
      selected: value.selected,
      declined: value.declined,
      identities: identities as Record<string, string>,
      review: packManagementReview(value.review),
      attemptId: value.attemptId,
    };
  } catch {
    return null;
  }
}

function decision(choices: PackManagementChoices, selected: readonly string[]): PackManagementSelection {
  const restored = choices.restorable.filter(id => selected.includes(id));
  return {
    revision: choices.revision,
    selected: choices.offered.filter(id => selected.includes(id)),
    declined: choices.offered.filter(id => !selected.includes(id)),
    ...(restored.length ? { restored } : {}),
  };
}

/** Bind exactly the displayed decision to the staged identities before enabling Apply. */
function reviewedDecision(selection: PackManagementSelection, preview: PackManagementPreview) {
  const offered = [...selection.selected, ...selection.declined];
  const restored = selection.restored ?? [];
  const identities: Record<string, string> = {};
  for (const id of offered) identities[id] = preview.identities[id];
  for (const id of restored) identities[id] = preview.restorable_identities?.[id] ?? "";
  if (preview.revision !== selection.revision
    || offered.length !== preview.offered.length || !offered.every(id => preview.offered.includes(id))
    || restored.length !== (preview.restored?.length ?? 0) || !restored.every(id => preview.restored?.includes(id))
    || Object.values(identities).some(value => !value)) {
    throw new Error("The add-on offer changed. Reload Settings and review again.");
  }
  return { ...selection, identities, review: preview.review, attemptId: newAttemptId() };
}

function saveUnresolvedCommit(commit: PackManagementCommit): void {
  try {
    window.localStorage.setItem(UNRESOLVED_COMMIT_KEY, JSON.stringify(commit));
  } catch {
    // Storage can be unavailable; the in-memory attempt still guards this session.
  }
}

function clearUnresolvedCommit(): void {
  try {
    window.localStorage.removeItem(UNRESOLVED_COMMIT_KEY);
  } catch {
    // Nothing retained to clear.
  }
}

/**
 * The pack-management view and consent. It reads the negotiated availability
 * first, so an older Runtime or an installation without the helper is explained
 * rather than silently ignored, then the PK-1 view, the shared preview and the
 * commit. A lost commit response keeps its attempt so the retry reconciles it
 * before any other change is sent.
 */
export const PackManagementSection: React.FC<PackManagementSectionProps> = ({ isMobile, isOpen, client }) => {
  const [state, setState] = useState<PackLoadState>("idle");
  const [availability, setAvailability] = useState<PackManagementAvailability | null>(null);
  const [view, setView] = useState<PackManagementView | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [choices, setChoices] = useState<PackManagementChoices | null>(null);
  const [approved, setApproved] = useState<PackManagementCommit | null>(null);
  const [preview, setPreview] = useState<PackManagementPreview | null>(null);
  const [pending, setPending] = useState<PackManagementCommit | null>(() => loadUnresolvedCommit());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const reload = useCallback(async () => {
    setState("loading");
    setError("");
    setPreview(null);
    setApproved(null);
    try {
      const nextAvailability = await client.packManagementAvailability();
      setAvailability(nextAvailability);
      if (!nextAvailability.available) {
        setView(null);
        setState("ready");
        return;
      }
      const nextView = await client.readPackManagementView();
      setView(nextView);
      setSelected(nextView.packs.filter((pack) => pack.installed).map((pack) => pack.pack_id));
      setChoices(null);
      setState("ready");
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : "Could not read packs.");
      setState("error");
    }
  }, [client]);

  useEffect(() => {
    if (isOpen) void reload();
  }, [isOpen, reload]);

  const toggle = (id: string, include: boolean) => {
    const pack = view?.packs.find(row => row.pack_id === id);
    const dependents = pack?.required_by.filter(other => selected.includes(other)) ?? [];
    if (!include && pack?.installed && dependents.length > 0) {
      setNotice(`${id} is required by ${dependents.join(", ")} and cannot be removed.`);
      return;
    }
    setNotice("");
    setPreview(null);
    setApproved(null);
    setSelected(ids => include ? [...ids, id] : ids.filter(other => other !== id));
  };

  const runPreview = async () => {
    if (!view) return;
    setBusy(true);
    setNotice("");
    try {
      if (!choices) {
        const offer = await client.readPackManagementChoices();
        if (offer.revision !== view.revision) {
          await reload();
          setNotice("The installed packs changed. Choose add-ons again.");
          return;
        }
        setChoices(offer);
        return;
      }
      const selection = decision(choices, selected);
      const next = await client.previewPackManagement(selection);
      setApproved(reviewedDecision(selection, next));
      setPreview(next);
    } catch (failure) {
      const reason = packManagementRefusalReason(failure);
      if (reason === "stale_preview") {
        await reload();
        setNotice("The pack view was stale; it has been reloaded. Preview again.");
      } else {
        setNotice(reason ?? (failure instanceof Error && failure.message ? failure.message : "Could not preview the pack changes."));
      }
    } finally {
      setBusy(false);
    }
  };

  const runCommit = async (commit: PackManagementCommit) => {
    setBusy(true);
    setNotice("");
    // Retained before sending: a lost reply, a closed modal or a page reload while the request
    // is in flight must all reconcile this exact attempt before any other change is sent.
    saveUnresolvedCommit(commit);
    try {
      const receipt = await client.commitPackManagement(commit);
      clearUnresolvedCommit();
      setPending(null);
      setPreview(null);
      setApproved(null);
      await reload();
      setNotice(
        `Applied ${receipt.changed_ids.length} change${receipt.changed_ids.length === 1 ? "" : "s"} at revision ${receipt.revision}.`,
      );
    } catch (failure) {
      const reason = packManagementRefusalReason(failure);
      if (reason === "stale_preview") {
        clearUnresolvedCommit();
        setPending(null);
        await reload();
        setNotice("The pack view was stale; it has been reloaded. Preview again.");
        return;
      }
      if (reason) {
        clearUnresolvedCommit();
        setPending(null);
        // A refused attempt is spent; the next consent carries a fresh one.
        setApproved({ ...commit, attemptId: newAttemptId() });
        setNotice(reason);
        return;
      }
      // The outcome is unknown: keep this exact attempt so a retry reconciles it.
      setPending(commit);
      setNotice("The response was lost. Retry to reconcile the same attempt before making another change.");
    } finally {
      setBusy(false);
    }
  };

  const confirm = () => {
    if (approved) void runCommit(approved);
  };

  const cancel = async () => {
    if (!approved) return;
    const { attemptId } = approved;
    setBusy(true);
    try {
      await client.cancelPackManagement(attemptId);
    } catch {
      // A local cancellation writes nothing; a lost acknowledgement still leaves the view unchanged.
    }
    setPreview(null);
    setApproved(null);
    clearUnresolvedCommit();
    setPending(null);
    setNotice("Cancelled. Nothing was changed.");
    setBusy(false);
  };

  const packs = view?.packs ?? [];
  const groups: ReadonlyArray<readonly [string, readonly PackManagementPack[]]> = [
    ["Callers", packs.filter((pack) => pack.calls.length > 0)],
    ["Extensions", packs.filter((pack) => pack.calls.length === 0 && pack.extends.length > 0)],
    ["Packs", packs.filter((pack) => pack.calls.length === 0 && pack.extends.length === 0)],
  ];
  const locked = busy || pending !== null;

  return (
    <div className="space-y-3">
      <h3 className="mb-3 text-sm font-medium text-muted-foreground">Pack management</h3>

      {state === "idle" || state === "loading" ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Reading installed packs…
        </p>
      ) : state === "error" ? (
        <div className="space-y-2 rounded-lg bg-muted/20 p-3">
          <p className="text-xs text-muted-foreground">{error}</p>
          <button
            type="button"
            onClick={() => void reload()}
            className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-muted/40"
          >
            <RotateCcw className="h-3 w-3" />
            Try again
          </button>
        </div>
      ) : availability && !availability.available ? (
        <div className="space-y-2 rounded-lg bg-muted/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <AlertCircle className="h-3.5 w-3.5" />
            Pack management is unavailable
          </p>
          <p className="text-xs text-muted-foreground">
            {availability.message ?? "Pack management is unavailable for this installation."}
          </p>
        </div>
      ) : view ? (
        <div className="space-y-3">
          <p className="px-1 text-xs text-muted-foreground">
            {packs.length} pack{packs.length === 1 ? "" : "s"} · revision {view.revision}
          </p>

          {groups
            .filter(([, list]) => list.length > 0)
            .map(([label, list]) => (
              <div key={label} className="space-y-2">
                <h4 className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {label}
                </h4>
                <div className="space-y-2">
                  {list.map((pack) => (
                    <PackRow key={pack.pack_id} pack={pack} isMobile={isMobile} />
                  ))}
                </div>
              </div>
            ))}

          {choices && (
            <fieldset disabled={locked} className="space-y-2 rounded-lg border p-3 text-sm">
              <legend className="px-1 font-medium">Optional add-ons</legend>
              {[...choices.offered, ...choices.restorable].map(id => {
                const restore = choices.restorable.includes(id);
                return (
                  <label key={id} className="flex items-center gap-2">
                    <input type="checkbox" checked={selected.includes(id)}
                      onChange={event => toggle(id, event.target.checked)} />
                    {restore ? "Restore" : "Include"} {id}
                  </label>
                );
              })}
              {!choices.offered.length && !choices.restorable.length && <p>No optional add-ons for this release.</p>}
            </fieldset>
          )}

          {view.problems.length > 0 && (
            <div className="space-y-1 rounded-lg bg-amber-50 p-3 dark:bg-amber-900/20">
              <p className="flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5" />
                Problems
              </p>
              {view.problems.map((problem) => (
                <p
                  key={`${problem.kind}:${problem.id}:${problem.point ?? ""}:${problem.path}`}
                  className="text-xs text-muted-foreground"
                >
                  <span className="font-mono">{problem.id}</span> ({problem.kind}): {problem.error} —{" "}
                  {problem.fix}
                </p>
              ))}
            </div>
          )}

          {notice && (
            <p role="status" className="px-1 text-xs text-muted-foreground">
              {notice}
            </p>
          )}

          {preview && (
            <div className="space-y-2 rounded-lg border border-border/60 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Impact</p>
              <ul className="space-y-1 text-xs text-muted-foreground">
                <li>Release roots: {preview.review.roots.join(", ")}</li>
                {preview.review.dependents.map((id) => (
                  <li key={`affected:${id}`}>Affected dependent: {id}</li>
                ))}
                {preview.add.map((id) => (
                  <li key={`add:${id}`}>Add: {id}</li>
                ))}
                {preview.review.removed.map((id) => (
                  <li key={`remove:${id}`}>Remove: {id}</li>
                ))}
                {preview.kept.map((id) => (
                  <li key={`kept:${id}`}>Kept: {id}</li>
                ))}
                {preview.skipped.map(([host, child, reason]) => (
                  <li key={`skipped:${host}:${child}`} className="text-amber-600 dark:text-amber-400">
                    Skipped {child} for {host}: {reason}
                  </li>
                ))}
              </ul>
              <details className="break-all text-xs text-muted-foreground">
                <summary className="cursor-pointer">Review source and pack identities</summary>
                <p>Source commit: {preview.review.commit}</p>
                <p>Release digest: {preview.review.release}</p>
                <p>Source digest: {preview.review.source}</p>
                <p>Decision digest: {preview.review.decision}</p>
                <ul>
                  {Object.entries(preview.review.staged).map(([id, digest]) => (
                    <li key={`staged:${id}`}>Staged {id}: {digest}</li>
                  ))}
                  {Object.entries(approved?.identities ?? {}).map(([id, identity]) => (
                    <li key={`identity:${id}`}>Identity {id}: {identity}</li>
                  ))}
                </ul>
              </details>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={confirm}
                  disabled={locked}
                  className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-emerald-800/50 dark:bg-emerald-900/20 dark:text-emerald-300"
                >
                  <Save className="h-3 w-3" />
                  Apply changes
                </button>
                {/* While an attempt awaits reconciliation the only action is Retry: cancelling here
                    would drop an attempt whose commit may already have been applied, then report
                    "Nothing was changed" for it. */}
                <button
                  type="button"
                  onClick={() => void cancel()}
                  disabled={locked}
                  className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {pending && (
            <div className="space-y-2 rounded-lg border border-amber-300 p-3 dark:border-amber-800/60">
              <p className="text-xs text-muted-foreground">The last change was not acknowledged.</p>
              <button
                type="button"
                onClick={() => void runCommit(pending)}
                disabled={busy}
                className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-700 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-amber-800/60 dark:bg-amber-900/20 dark:text-amber-300"
              >
                <RotateCcw className="h-3 w-3" />
                Retry
              </button>
            </div>
          )}

          {!preview && !pending && (
            <button
              type="button"
              onClick={() => void runPreview()}
              disabled={locked}
              className="inline-flex items-center gap-1 rounded border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" />
              {choices ? "Preview changes" : "Choose add-ons"}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
};

export { ExtensionsSection };
