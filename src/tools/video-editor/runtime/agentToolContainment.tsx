/**
 * Agent-authored tool containment (Plan 41, owner amendment 6).
 *
 * The unified admission/loading path (`admittedElementLoader` + `admitted-elements`) keeps the last *verified* build
 * live while a replacement is fetched, digest-checked and imported, and reverts automatically when that build or mount
 * fails. A build that verifies and mounts but then throws while rendering is invisible to that check, so the host keeps
 * the last build that actually rendered here and contains a render crash in one click.
 *
 * Restoring the last working build is a **tool-version revert**, not an undo-stack entry: it swaps one mounted
 * component, so it never touches the timeline's edit history, the project document or the layout, and needs no App
 * restart. Nothing here is a sandbox; local project-pack source stays the creator's own trusted code.
 */
import { Component, type ComponentType, type ReactNode } from 'react';
import type { AstridElementComponentProps } from './astrid-element-host';

/** A tool's stable identity. A new revision is the same tool, so a revert can cross revisions. */
export type AgentToolRef = { packId: string; kind: string; id: string };

/** A crash the host contained: the build that threw, and the reason. */
export type AgentToolCrash = { toolRef: AgentToolRef; failedRevision: string; error: Error };

/** A one-click revert: the crashed build and the earlier build the artist restored. */
export type AgentToolRestore = AgentToolCrash & { restoredRevision: string };

type AgentToolComponent = ComponentType<AstridElementComponentProps>;
type LastWorkingTool = { revision: string; component: AgentToolComponent };

const toolKey = (ref: AgentToolRef) => JSON.stringify([ref.packId, ref.kind, ref.id]);

// The last build of each tool the host mounted without it throwing. Keyed by tool identity, not revision, so a revert
// restores the earlier revision. Module-scoped so it survives the re-render a swap causes — no App restart.
const lastWorkingByTool = new Map<string, LastWorkingTool>();

/** Records the build the host just rendered cleanly, so it can be restored after a later revision crashes. */
export function rememberAgentToolMount(ref: AgentToolRef, revision: string, component: AgentToolComponent): void {
  lastWorkingByTool.set(toolKey(ref), { revision, component });
}

/** The last build of this tool that rendered without throwing, or null when none has. */
export function lastWorkingAgentTool(ref: AgentToolRef): LastWorkingTool | null {
  return lastWorkingByTool.get(toolKey(ref)) ?? null;
}

/** Forget every remembered build. A project switch starts clean; tests call it for isolation. */
export function clearAgentToolContainment(): void {
  lastWorkingByTool.clear();
}

// The crashes the current client-render pass contained, or null when no pass is active. A preview mount contains a
// crash silently (the rest of the timeline keeps rendering); an export must not, because a contained crash bakes the
// fallback card into the frames. The render path opens a pass around `renderMediaOnWeb` and fails the export when the
// pass collected a crash.
let activeRenderPass: AgentToolCrash[] | null = null;

/** Open a client-render pass. Any tool crash the boundary contains until the pass ends is collected for that export. */
export function beginAgentToolRenderPass(): void {
  activeRenderPass = [];
}

/** Close the pass, returning the crashes it contained. A non-empty result means the export is not truthful. */
export function endAgentToolRenderPass(): AgentToolCrash[] {
  const crashes = activeRenderPass ?? [];
  activeRenderPass = null;
  return crashes;
}

export interface AgentToolBoundaryProps {
  /** The tool's stable identity; only this tool is swapped and reverted. */
  toolRef: AgentToolRef;
  /** The admitted revision this mount is running. */
  revision: string;
  /** The build the host resolved for this revision. */
  Component: AgentToolComponent;
  componentProps: AstridElementComponentProps;
  /** Human-readable tool name for the fallback and the restored notice. */
  label?: string;
  /** Called once per contained crash, after the fallback renders. */
  onContained?: (crash: AgentToolCrash) => void;
  /** Called once when the artist's one click restores the last working build. */
  onRestored?: (restore: AgentToolRestore) => void;
}

interface AgentToolBoundaryState {
  error: Error | null;
  restored: LastWorkingTool | null;
}

/**
 * Host-owned error boundary for one agent-authored tool. A build that renders cleanly becomes the tool's last working
 * build; a later build that throws is replaced by a compact fallback offering a one-click revert, and everything
 * outside this boundary (the rest of the timeline, the project and its edit history) keeps rendering.
 */
export class AgentToolBoundary extends Component<AgentToolBoundaryProps, AgentToolBoundaryState> {
  state: AgentToolBoundaryState = { error: null, restored: null };
  /** The build that crashed, so the host swapping in a different build retries instead of looping on the same one. */
  private crashed: AgentToolComponent | null = null;

  static getDerivedStateFromError(error: Error): AgentToolBoundaryState {
    return { error, restored: null };
  }

  override componentDidMount(): void {
    this.record();
  }

  override componentDidCatch(error: Error): void {
    this.crashed = this.props.Component;
    const crash = { toolRef: this.props.toolRef, failedRevision: this.props.revision, error };
    console.error(`[AgentToolBoundary] "${this.props.label ?? this.props.toolRef.id}" revision ${this.props.revision} stopped responding: ${error.message}`);
    activeRenderPass?.push(crash);
    this.props.onContained?.(crash);
  }

  override componentDidUpdate(prevProps: AgentToolBoundaryProps): void {
    const admittedNewerBuild = prevProps.Component !== this.props.Component;
    if (this.state.error) {
      // The host admitted a different build: retry it. The build that crashed is never retried by itself.
      if (admittedNewerBuild && this.props.Component !== this.crashed) {
        this.crashed = null;
        this.setState({ error: null, restored: null });
      }
      return;
    }
    if (this.state.restored && admittedNewerBuild) {
      // A newer build of the same tool was admitted after a one-click revert. Clear the restore latch so the new
      // revision mounts; the follow-up commit records it as the tool's last working build. Without this the tool stays
      // frozen on the restored build until the editor remounts.
      this.setState({ restored: null });
      return;
    }
    this.record();
  }

  /**
   * Remembers the build as this tool's last working one. A commit that already carries a caught error never records the
   * build that crashed (React still calls `componentDidMount` on the retry that renders the fallback), and a build the
   * artist already restored is not re-recorded.
   */
  private record(): void {
    if (this.state.error || this.state.restored) return;
    rememberAgentToolMount(this.props.toolRef, this.props.revision, this.props.Component);
  }

  /** The one click: swap this tool back to the last build that rendered, leaving the project untouched. */
  private restore = (): void => {
    const { toolRef, revision, Component } = this.props;
    const error = this.state.error;
    const last = lastWorkingAgentTool(toolRef);
    if (!error || !last || last.component === Component) return;
    this.setState({ error: null, restored: last });
    this.props.onRestored?.({ toolRef, failedRevision: revision, error, restoredRevision: last.revision });
  };

  override render(): ReactNode {
    const { toolRef, revision, Component, componentProps, label } = this.props;
    const { error, restored } = this.state;
    const name = label ?? toolRef.id;
    if (restored) {
      const Restored = restored.component;
      return (
        <div data-agent-tool-restored="true" data-agent-tool-id={toolRef.id} data-agent-tool-revision={restored.revision}>
          <div role="status" data-agent-tool-restored-notice="true">
            Restored the last working version of {name} (revision {restored.revision}).
          </div>
          <Restored {...componentProps} />
        </div>
      );
    }
    if (error) {
      const last = lastWorkingAgentTool(toolRef);
      const canRestore = !!last && last.component !== Component;
      return (
        <div role="alert" data-agent-tool-error="true" data-agent-tool-id={toolRef.id} data-agent-tool-revision={revision}>
          <div>{name} stopped responding; the rest of the timeline is unaffected.</div>
          <div data-agent-tool-error-message="true" title={error.message}>{error.message}</div>
          {canRestore ? (
            <button type="button" data-agent-tool-revert="true" onClick={this.restore}>
              Revert to last working version ({last.revision})
            </button>
          ) : (
            <span data-agent-tool-no-revert="true">No earlier build is available; re-admit the tool to continue.</span>
          )}
        </div>
      );
    }
    return <Component {...componentProps} />;
  }
}
