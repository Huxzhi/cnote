import '@excalidraw/excalidraw/index.css'
import 'katex/dist/katex.min.css'
import './plugins/core/editor/cm6/callout.css'
import './App.css'
import { App } from './App.ts'
import './components/Notice.css'
import { Notice } from './components/Notice.ts'
import './plugins/core/canvas/canvas.css'
import './plugins/core/tags/tags.css'
import './plugins/editing-toolbar/editingToolbar.css'
import './plugins/excalidraw/excalidraw.css'
import './plugins/global-graph/globalGraph.css'
import './plugins/projects/projects.css'
import './plugins/tasks/tasks.css'
import './settings/settings.css'
import {
  getLastVaultKind,
  reopenStoredVault,
} from './vault/adapters/local.ts'
import { reopenManagedVault } from './vault/adapters/opfs.ts'
import type { VaultAdapter } from './vault/adapters/VaultAdapter.ts'
import { renderVaultGate, type VaultOpenKind } from './vaultGate.ts'
import './workspace/layout.css'
import './workspace/materials.css'
import { registerOfflineApp } from './offline.ts'
import { registerBundledPlugins } from './plugins/discoverPlugins.ts'

const appRoot = document.querySelector<HTMLDivElement>('#app')!
let activeApp: App | null = null
let appTransition: Promise<void> = Promise.resolve()

function exposeApp(app: App | null): void {
  // 仅供本地开发时在浏览器控制台检查当前 App。
  if (import.meta.env.DEV) Object.assign(window, { cnoteApp: app })
}

async function replaceApp(vault: VaultAdapter, kind: VaultOpenKind): Promise<void> {
  await activeApp?.close()
  activeApp = null
  exposeApp(null)

  const app = new App(appRoot, vault)
  activeApp = app
  exposeApp(app)
  app.on('vault-switch-request', () => void requestVaultSwitch())
  try {
    registerBundledPlugins(app)
    await app.start({ condition: kind })
  } catch (error) {
    await app.close()
    if (activeApp === app) activeApp = null
    exposeApp(null)
    showVaultGate()
    throw error
  }
}

function queueApp(vault: VaultAdapter, kind: VaultOpenKind): Promise<void> {
  appTransition = appTransition
    .catch(() => {})
    .then(() => replaceApp(vault, kind))
  return appTransition
}

async function requestVaultSwitch(): Promise<void> {
  try { await activeApp?.close() } catch (error) {
    new Notice(error instanceof Error ? error.message : String(error))
    return
  }
  activeApp = null
  exposeApp(null)
  showVaultGate()
}

function showVaultGate(): void {
  renderVaultGate(appRoot, async (vault, kind, initialFile) => {
    await queueApp(vault, kind)
    if (initialFile && activeApp) {
      await activeApp.metadataCache.whenReady()
      await activeApp.workspace.openFile(initialFile)
    }
  })
}

async function bootstrap(): Promise<void> {
  try {
    const lastKind = await getLastVaultKind()
    const vault = lastKind === 'local'
      ? await reopenStoredVault()
      : lastKind === 'opfs'
        ? await reopenManagedVault()
        : null
    if (vault && lastKind) {
      await queueApp(vault, lastKind)
      return
    }
  } catch {
    // Permission changes or a removed OPFS root fall through to Vault Gate.
  }
  showVaultGate()
}

void bootstrap()
registerOfflineApp()
