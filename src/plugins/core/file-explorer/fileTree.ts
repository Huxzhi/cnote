import type { IconNode } from 'lucide'
import {
  ChevronDown,
  ChevronRight,
  createElement as createLucideElement,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide'
import { View } from '../../../components/View.ts'
import { Component } from '../../../components/Component.ts'
import type { VaultEntry } from '../../../vault/vault.ts'
import { dirname, isValidName, joinPath } from '../../../vault/vault.ts'
import {
  getStoredVaultInfo,
  openVaultViaPicker,
  reopenStoredVault,
} from '../../../vault/fsAccess.ts'
import type { WorkspaceLeaf } from '../../../workspace/workspace.ts'

type Editing =
  | { mode: 'create-file' | 'create-folder'; dir: string }
  | { mode: 'rename'; entry: VaultEntry }
  | null

function icon(node: IconNode): SVGElement {
  const el = createLucideElement(node)
  el.setAttribute('width', '14')
  el.setAttribute('height', '14')
  return el
}

// 文件树视图：惰性展开（点开才 list 该层）+ 完整 CRUD。
export class FileTreeView extends View {
  private readonly vaultSubs = new Component()

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    const app = this.app
    const getVault = () => app.getVault()
    const openNewVault = async (): Promise<boolean> => {
      try {
        await app.openVault(await openVaultViaPicker())
        return true
      } catch {
        return false
      }
    }
    this.containerEl.className = 'workspace-view file-tree'
    const el = this.containerEl

    const expanded = new Set<string>()
    const children = new Map<string, VaultEntry[]>()
    let selected: VaultEntry | null = null
    let editing: Editing = null
    let errorText = ''

    // 树的刷新由 vault 事件驱动；换库时重绑订阅
    const vaultSubs = this.vaultSubs

    function bindVaultEvents(): void {
      vaultSubs.unload()
      const vault = getVault()
      if (!vault) return
      const refreshParent = (path: string) => void refreshDirs([dirname(path)])
      vaultSubs.register(vault.on('create', refreshParent))
      vaultSubs.register(vault.on('delete', refreshParent))
      vaultSubs.register(
        vault.on(
          'rename',
          (oldPath, newPath) =>
            void refreshDirs([dirname(oldPath), dirname(newPath)]),
        ),
      )
    }

    // 只刷新受影响、且当前已在展示的目录层
    async function refreshDirs(dirs: string[]): Promise<void> {
      const vault = getVault()
      if (!vault) return
      for (const dir of new Set(dirs)) {
        if (dir === '' || children.has(dir)) {
          try {
            await listDir(dir)
          } catch {
            children.delete(dir)
            expanded.delete(dir)
          }
        }
      }
      render()
    }

    const unwatchVault = app.on('vault-changed', () => {
      bindVaultEvents()
      void refreshAll()
    })

    async function listDir(dir: string): Promise<void> {
      const vault = getVault()
      if (!vault) return
      // 隐藏点文件/点目录（含配置目录 .cnote）
      const entries = await vault.list(dir)
      children.set(
        dir,
        entries.filter((e) => !e.name.startsWith('.')),
      )
    }

    async function refreshAll(): Promise<void> {
      const vault = getVault()
      if (!vault) {
        render()
        return
      }
      await listDir('')
      for (const dir of [...expanded]) {
        try {
          await listDir(dir)
        } catch {
          expanded.delete(dir) // 目录已不存在
          children.delete(dir)
        }
      }
      render()
    }

    // 新建/重命名/删除后刷新受影响目录
    async function afterMutation(dir: string): Promise<void> {
      errorText = ''
      editing = null
      try {
        await listDir(dir)
      } catch {
        /* 目录本身没了，交给下次全量刷新 */
      }
      render()
    }

    function targetDir(): string {
      if (!selected) return ''
      return selected.kind === 'folder' ? selected.path : dirname(selected.path)
    }

    function render(): void {
      el.innerHTML = ''
      const vault = getVault()
      if (!vault) {
        renderEmptyState()
        return
      }
      el.append(buildToolbar(), buildList())
    }

    function renderEmptyState(): void {
      const box = document.createElement('div')
      box.className = 'file-tree__empty'
      const pick = document.createElement('button')
      pick.type = 'button'
      pick.className = 'file-tree__open-btn'
      pick.textContent = '选择文件夹'
      pick.addEventListener('click', () => {
        void openNewVault().then((ok) => {
          if (ok) void refreshAll()
        })
      })
      box.appendChild(pick)
      void getStoredVaultInfo().then((info) => info?.name ?? null).catch(() => null).then((name) => {
        if (!name) return
        const reopen = document.createElement('button')
        reopen.type = 'button'
        reopen.className = 'file-tree__open-btn'
        reopen.textContent = `重新打开 "${name}"`
        reopen.addEventListener('click', () => {
          void reopenStoredVault({ request: true }).then(async (vault) => {
            if (vault) await app.openVault(vault)
            return vault !== null
          }).catch(() => false).then((ok) => {
            if (ok) void refreshAll()
          })
        })
        box.insertBefore(reopen, pick)
      })
      el.appendChild(box)
    }

    function buildToolbar(): HTMLElement {
      const bar = document.createElement('div')
      bar.className = 'file-tree__toolbar'
      const actions: Array<{
        node: IconNode
        title: string
        onClick: () => void
      }> = [
        {
          node: FilePlus,
          title: '新建文件',
          onClick: () => {
            editing = { mode: 'create-file', dir: targetDir() }
            expanded.add(targetDir())
            void ensureListed(targetDir()).then(render)
          },
        },
        {
          node: FolderPlus,
          title: '新建文件夹',
          onClick: () => {
            editing = { mode: 'create-folder', dir: targetDir() }
            expanded.add(targetDir())
            void ensureListed(targetDir()).then(render)
          },
        },
        { node: RefreshCw, title: '刷新', onClick: () => void refreshAll() },
        {
          node: FolderOpen,
          title: '打开其他文件夹',
          onClick: () => {
            void openNewVault().then((ok) => {
              if (ok) {
                // 换库后旧的展开/缓存/选中全部失效
                expanded.clear()
                children.clear()
                selected = null
                editing = null
                errorText = ''
                void refreshAll()
              }
            })
          },
        },
      ]
      for (const action of actions) {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'file-tree__tool'
        btn.title = action.title
        btn.appendChild(icon(action.node))
        btn.addEventListener('click', action.onClick)
        bar.appendChild(btn)
      }
      return bar
    }

    async function ensureListed(dir: string): Promise<void> {
      if (!children.has(dir)) await listDir(dir).catch(() => {})
    }

    function buildList(): HTMLElement {
      const list = document.createElement('div')
      list.className = 'file-tree__list'
      if (errorText) {
        const err = document.createElement('div')
        err.className = 'file-tree__error'
        err.textContent = errorText
        list.appendChild(err)
      }
      if (editing && editing.mode !== 'rename' && editing.dir === '') {
        list.appendChild(buildInputRow(0))
      }
      appendDir(list, '', 0)
      return list
    }

    function appendDir(list: HTMLElement, dir: string, depth: number): void {
      for (const entry of children.get(dir) ?? []) {
        if (editing?.mode === 'rename' && editing.entry.path === entry.path) {
          list.appendChild(buildInputRow(depth, entry))
          continue
        }
        list.appendChild(buildRow(entry, depth))
        if (entry.kind === 'folder') {
          if (
            editing &&
            editing.mode !== 'rename' &&
            editing.dir === entry.path
          ) {
            list.appendChild(buildInputRow(depth + 1))
          }
          if (expanded.has(entry.path)) appendDir(list, entry.path, depth + 1)
        }
      }
    }

    function buildRow(entry: VaultEntry, depth: number): HTMLElement {
      const row = document.createElement('div')
      row.className = 'file-tree__row'
      row.classList.toggle(
        'file-tree__row--selected',
        selected?.path === entry.path,
      )
      row.style.paddingLeft = `${8 + depth * 14}px`

      if (entry.kind === 'folder') {
        row.appendChild(
          icon(expanded.has(entry.path) ? ChevronDown : ChevronRight),
        )
      } else {
        const spacer = document.createElement('span')
        spacer.className = 'file-tree__spacer'
        row.appendChild(spacer)
      }

      const name = document.createElement('span')
      name.className = 'file-tree__name'
      name.textContent = entry.name
      row.appendChild(name)

      const actions = document.createElement('span')
      actions.className = 'file-tree__row-actions'
      const renameBtn = document.createElement('button')
      renameBtn.type = 'button'
      renameBtn.title = '重命名'
      renameBtn.appendChild(icon(Pencil))
      renameBtn.addEventListener('click', (e) => {
        e.stopPropagation()
        editing = { mode: 'rename', entry }
        errorText = ''
        render()
      })
      const deleteBtn = document.createElement('button')
      deleteBtn.type = 'button'
      deleteBtn.title = '删除'
      deleteBtn.appendChild(icon(Trash2))
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation()
        void handleDelete(entry)
      })
      actions.append(renameBtn, deleteBtn)
      row.appendChild(actions)

      row.addEventListener('click', () => {
        selected = entry
        if (entry.kind === 'folder') {
          if (expanded.has(entry.path)) {
            expanded.delete(entry.path)
            render()
          } else {
            expanded.add(entry.path)
            void ensureListed(entry.path).then(render)
          }
        } else {
          render()
          app.openFile(entry.path)
        }
      })
      return row
    }

    function buildInputRow(
      depth: number,
      renameTarget?: VaultEntry,
    ): HTMLElement {
      const row = document.createElement('div')
      row.className = 'file-tree__input-row'
      row.style.paddingLeft = `${8 + depth * 14}px`
      const input = document.createElement('input')
      input.type = 'text'
      input.className = 'file-tree__input'
      if (renameTarget) input.value = renameTarget.name
      row.appendChild(input)
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter')
          void confirmInput(input.value.trim(), renameTarget)
        if (e.key === 'Escape') {
          editing = null
          errorText = ''
          render()
        }
      })
      queueMicrotask(() => {
        input.focus()
        input.select()
      })
      return row
    }

    async function confirmInput(
      name: string,
      renameTarget?: VaultEntry,
    ): Promise<void> {
      const vault = getVault()
      if (!vault || !editing) return
      if (!isValidName(name)) {
        errorText = `非法名称: "${name}"`
        render()
        return
      }
      try {
        if (editing.mode === 'rename' && renameTarget) {
          const newPath = joinPath(dirname(renameTarget.path), name)
          if (newPath !== renameTarget.path) {
            await vault.rename(renameTarget.path, newPath)
            if (renameTarget.kind === 'folder') {
              // 展开/缓存键跟着改
              for (const d of [...expanded]) {
                if (
                  d === renameTarget.path ||
                  d.startsWith(`${renameTarget.path}/`)
                ) {
                  expanded.delete(d)
                  expanded.add(newPath + d.slice(renameTarget.path.length))
                }
              }
              children.clear()
              await listDir('')
              for (const d of [...expanded])
                await listDir(d).catch(() => expanded.delete(d))
            }
          }
          await afterMutation(dirname(renameTarget.path))
        } else if (editing.mode === 'create-file') {
          await vault.write(joinPath(editing.dir, name), '')
          await afterMutation(editing.dir)
        } else if (editing.mode === 'create-folder') {
          await vault.mkdir(joinPath(editing.dir, name))
          await afterMutation(editing.dir)
        }
      } catch (err) {
        errorText = err instanceof Error ? err.message : String(err)
        render()
      }
    }

    async function handleDelete(entry: VaultEntry): Promise<void> {
      const vault = getVault()
      if (!vault) return
      const hint = entry.kind === 'folder' ? '（含其中所有内容）' : ''
      if (!window.confirm(`删除 "${entry.path}"${hint}？`)) return
      try {
        await vault.remove(entry.path)
        if (selected?.path === entry.path) selected = null
        expanded.delete(entry.path)
        children.delete(entry.path)
        await afterMutation(dirname(entry.path))
      } catch (err) {
        errorText = err instanceof Error ? err.message : String(err)
        render()
      }
    }

    bindVaultEvents()
    void refreshAll()

    this.register(() => unwatchVault())
  }

  getViewType(): string {
    return 'file-tree'
  }

  onClose(): void {
    this.vaultSubs.unload()
  }
}
