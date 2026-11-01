/**
 * cnote-workspace client half.
 *
 * Owns the pane/tab store and exposes it as `ctx.cnoteWorkspace`. The cnote
 * shell renders `workspace.tree` and `workspace.view`; file view plugins
 * register through the same service. File-tree data comes from `ctx.cnote`.
 */
// @ts-nocheck
import * as React from 'react'
import { createWorkspaceStore } from './workspace.ts'
import { registerFallbackViews, WorkspacePanes } from './workspace-ui.ts'
import { WorkspaceTree } from './tree.ts'

export default {
  apply(ctx) {
    const source = ctx.get ? ctx.get('cnote') : undefined
    const workspace = createWorkspaceStore()
    registerFallbackViews(workspace)
    workspace.view = (props) => React.createElement(WorkspacePanes, { store: workspace, ...props })
    workspace.tree = source
      ? (props) => React.createElement(WorkspaceTree, { source, store: workspace, ...props })
      : () => React.createElement('div', { style: { padding: 16, opacity: 0.6 } }, 'cnote source is not loaded')
    if (typeof ctx.provide === 'function') {
      ctx.provide('cnoteWorkspace', workspace)
    } else {
      console.warn('[cnote-workspace] ctx.provide is unavailable; view plugins cannot attach')
    }
    ctx.effect(() => () => workspace.dispose(), 'cnote-workspace: dispose')
  },
}
