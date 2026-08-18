import '@excalidraw/excalidraw/index.css'
import './App.css'
import { App } from './App.ts'
import './components/Notice.css'
import './plugins/core/tags/tags.css'
import './plugins/excalidraw/excalidraw.css'
import './plugins/folder-overview/folderOverview.css'
import './plugins/global-graph/globalGraph.css'
import './settings/settings.css'
import {
  openVaultViaPicker,
} from './vault/adapters/local.ts'
import type { Vault } from './vault/vault.ts'
import { renderVaultGate } from './vaultGate.ts'
import './workspace/layout.css'

const appRoot = document.querySelector<HTMLDivElement>('#app')!
let activeApp: App | null = null
let sessionTransition: Promise<void> = Promise.resolve()

function exposeApp(app: App | null): void {
  // 仅供本地开发时在浏览器控制台检查运行中的 Vault Session。
  if (import.meta.env.DEV) Object.assign(window, { cnoteApp: app })
}

async function replaceSession(vault: Vault): Promise<void> {
  await activeApp?.close()
  activeApp = null
  exposeApp(null)

  const app = new App(appRoot, vault)
  activeApp = app
  exposeApp(app)
  app.on('vault-switch-request', (kind) => void requestVaultSwitch(kind))
  try {
    await app.start()
  } catch (error) {
    await app.close()
    if (activeApp === app) activeApp = null
    exposeApp(null)
    showVaultGate()
    throw error
  }
}

function queueSession(vault: Vault): Promise<void> {
  sessionTransition = sessionTransition
    .catch(() => {})
    .then(() => replaceSession(vault))
  return sessionTransition
}

async function requestVaultSwitch(kind: 'local' | 'opfs'): Promise<void> {
  if (kind === 'opfs') {
    await activeApp?.close()
    activeApp = null
    exposeApp(null)
    showVaultGate()
    return
  }
  try {
    const vault = await openVaultViaPicker()
    await queueSession(vault)
  } catch {
    // 本地 picker 取消或后端不可用时保留当前 Session。
  }
}

function showVaultGate(): void {
  renderVaultGate(appRoot, (vault) => void queueSession(vault))
}

async function bootstrap(): Promise<void> {
  showVaultGate()
}

void bootstrap()
