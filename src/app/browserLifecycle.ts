import type { FileMaintenance } from './FileMaintenance.ts'
import type { Workspace } from '../workspace/workspace.ts'
import { hasUnsavedWorkspaceChanges } from './workspaceServices.ts'

export interface BrowserLifecycleOptions {
  workspace: Workspace
  fileMaintenance: FileMaintenance
  flush: () => void | Promise<void>
}

/** Registers browser-only lifecycle events and returns their shared cleanup. */
export function registerBrowserLifecycle(
  options: BrowserLifecycleOptions,
): () => void {
  const handleBeforeUnload = (event: BeforeUnloadEvent) => {
    if (!hasUnsavedWorkspaceChanges(options.workspace)) return
    event.preventDefault()
    event.returnValue = ''
  }
  const handlePageHide = () => {
    void options.flush()
  }
  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible')
      options.fileMaintenance.verifyWhenVisible()
  }

  window.addEventListener('beforeunload', handleBeforeUnload)
  window.addEventListener('pagehide', handlePageHide)
  document.addEventListener('visibilitychange', handleVisibilityChange)
  return () => {
    window.removeEventListener('beforeunload', handleBeforeUnload)
    window.removeEventListener('pagehide', handlePageHide)
    document.removeEventListener('visibilitychange', handleVisibilityChange)
  }
}
