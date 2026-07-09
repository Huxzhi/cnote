import './workspace/workspace.css'
import './views/views.css'
import { createWorkspace } from './workspace/workspace.ts'
import type { Vault } from './vault/vault.ts'
import { MemoryVault, basename } from './vault/vault.ts'
import {
  openVaultViaPicker,
  reopenStoredVault,
  getStoredVaultInfo,
} from './vault/fsAccess.ts'
import { createMarkdownEditorView } from './views/editor.ts'
import { createFileTreeView } from './views/fileTree.ts'
import { Component } from './events.ts'

const app = document.querySelector<HTMLDivElement>('#app')!
const ws = createWorkspace(app, window.localStorage)
ws.setStatusBar('left', 'cnote workspace')

// ---- vault 装配 ----

let vault: Vault | null = null
const vaultListeners = new Set<() => void>()

// 已打开 leaf 与文件事件的协调（重命名跟随、删除关闭），换库时重绑
const appVaultSubs = new Component()

function bindVaultForLeaves(v: Vault): void {
  appVaultSubs.unload()
  appVaultSubs.register(
    v.on('rename', (oldPath, newPath) => {
      const open = findMarkdownLeaf(oldPath)
      if (!open) return
      // 先建新 leaf 再关旧的：旧的若是主区最后一个 tab，先关会 no-op 留下脏 tab
      ws.createLeaf({
        type: 'markdown',
        title: basename(newPath),
        state: { path: newPath },
      })
      ws.closeLeaf(open.id)
    }),
  )
  appVaultSubs.register(
    v.on('delete', (path) => {
      const open = findMarkdownLeaf(path)
      if (open) ws.closeLeaf(open.id) // 事件在删除之后：编辑器的 stat 守卫让冲刷安全落空
    }),
  )
}

function setVault(next: Vault): void {
  vault = next
  bindVaultForLeaves(next)
  for (const cb of vaultListeners) cb()
}

const useMemoryVault =
  new URLSearchParams(location.search).get('vault') === 'memory'
if (useMemoryVault) {
  vault = new MemoryVault({
    'welcome.md': '# 欢迎\n\n这是内存 vault，用于无头验证。',
    'notes/a.md': '# A\n\n第一篇笔记。',
    'notes/b.md': '# B',
    'notes/sub/deep.md': '深层文件',
  })
  bindVaultForLeaves(vault)
}

function findMarkdownLeaf(path: string) {
  return ws
    .listLeaves()
    .find(
      (l) =>
        l.view.type === 'markdown' &&
        (l.view.state as { path?: string } | null)?.path === path,
    )
}

function openFile(path: string): void {
  const existing = findMarkdownLeaf(path)
  if (existing) {
    ws.setActiveLeaf(existing.id)
    return
  }
  ws.createLeaf({ type: 'markdown', title: basename(path), state: { path } })
}

// ---- 视图注册 ----

ws.registerView(
  'markdown',
  createMarkdownEditorView({
    getVault: () => vault,
    workspace: ws,
    onVaultChanged: (cb) => void vaultListeners.add(cb),
  }),
)

ws.registerView(
  'file-tree',
  createFileTreeView({
    getVault: () => vault,
    onVaultChanged: (cb) => void vaultListeners.add(cb),
    getStoredVaultName: async () => {
      if (useMemoryVault) return null
      const info = await getStoredVaultInfo().catch(() => null)
      return info?.name ?? null
    },
    openStoredVault: async () => {
      const v = await reopenStoredVault({ request: true }).catch(() => null)
      if (v) setVault(v)
      return v !== null
    },
    openNewVault: async () => {
      try {
        setVault(await openVaultViaPicker())
        return true
      } catch {
        return false // 用户取消 picker
      }
    },
    openFile,
  }),
)

// ---- 启动 ----

// 左侧栏没有文件树 leaf 时补一个
if (!ws.listLeaves().some((l) => l.view.type === 'file-tree')) {
  ws.createLeaf({ type: 'file-tree', title: '文件' }, { region: 'left' })
}

// 已授权时静默重开上次的文件夹
if (!useMemoryVault) {
  void reopenStoredVault()
    .then((v) => {
      if (v) setVault(v)
    })
    .catch(() => {})
}
