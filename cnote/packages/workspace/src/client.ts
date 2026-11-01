/**
 * cnote-workspace client half.
 *
 * Owns the pane/tab store and exposes it as `ctx.cnoteWorkspace`. The cnote
 * shell renders `workspace.tree` and `workspace.view`; file view plugins
 * register through the same service. The tree waits for `ctx.cnote` through
 * Cordis injection because package load and apply order are not the same thing.
 */
// @ts-nocheck
import * as React from 'react'
import { createWorkspaceStore } from './workspace.ts'
import { registerFallbackViews, WorkspacePanes } from './workspace-ui.ts'
import { WorkspaceTreeHost } from './tree.ts'

export default {
  apply(ctx) {
    const workspace = createWorkspaceStore()
    registerFallbackViews(workspace)

    let source = ctx.get ? ctx.get('cnote') : undefined
    const sourceListeners = new Set()
    const sourceHolder = {
      getSnapshot: () => source,
      subscribe: (listener) => {
        sourceListeners.add(listener)
        return () => sourceListeners.delete(listener)
      },
    }
    const setSource = (next) => {
      if (!next || next === source) return
      source = next
      for (const listener of [...sourceListeners]) listener()
    }
    workspace.source = sourceHolder

    workspace.view = (props) => React.createElement(WorkspacePanes, { store: workspace, ...props })
    workspace.tree = (props) =>
      React.createElement(WorkspaceTreeHost, {
        store: workspace,
        sourceHolder,
        ...props,
      })

    if (typeof ctx.inject === 'function') {
      ctx.inject(['cnote'], (sourceCtx) => {
        setSource(sourceCtx.get ? sourceCtx.get('cnote') : undefined)
      })
    }

    if (typeof ctx.provide === 'function') {
      ctx.provide('cnoteWorkspace', workspace)
    } else {
      console.warn('[cnote-workspace] ctx.provide is unavailable; view plugins cannot attach')
    }
    ctx.effect(() => () => workspace.dispose(), 'cnote-workspace: dispose')
  },
}
