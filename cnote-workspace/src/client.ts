/**
 * cnote-workspace client half.
 *
 * Owns the pane/tab store and exposes it as `ctx.cnoteWorkspace`. The cnote
 * shell renders `workspace.view`; file view plugins register through the same
 * service. This package has no dependency on CM6 or any concrete file type.
 */
// @ts-nocheck
import * as React from 'react'
import { createWorkspaceStore } from './workspace.ts'
import { registerFallbackViews, WorkspacePanes } from './workspace-ui.ts'

export default {
  apply(ctx) {
    const workspace = createWorkspaceStore()
    registerFallbackViews(workspace)
    workspace.view = (props) => React.createElement(WorkspacePanes, { store: workspace, ...props })
    if (typeof ctx.provide === 'function') {
      ctx.provide('cnoteWorkspace', workspace)
    } else {
      console.warn('[cnote-workspace] ctx.provide is unavailable; view plugins cannot attach')
    }
    ctx.effect(() => () => workspace.dispose(), 'cnote-workspace: dispose')
  },
}
