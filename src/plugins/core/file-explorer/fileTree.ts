import type { IconNode } from 'lucide'
import {
  ChevronDown,
  ChevronRight,
  createElement as createLucideElement,
  Database,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide'
import { ItemView } from '../../../components/ItemView.ts'
import { Menu } from '../../../components/Menu.ts'
import { canMoveEntry } from '../../../fileManager.ts'
import type { VaultEntry } from '../../../vault/adapters/VaultAdapter.ts'
import { dirname, isValidName, joinPath } from '../../../vault/adapters/VaultAdapter.ts'
import type { WorkspaceLeaf } from '../../../workspace/runtime.ts'
import {
  setDraggedVaultEntry,
} from '../../../drag/vaultEntry.ts'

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

// 文件树视图直接读取 Vault 的 fileMap；这里只保留展开、选中、编辑等 UI 状态。
export class FileTreeView extends ItemView {
  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    const app = this.app
    this.contentEl.className = 'workspace-view-content file-tree'
    const el = this.contentEl
    const dragManager = app.dragManager

    const expanded = new Set<string>()
    let selectedPath: string | null = null
    let editing: Editing = null
    let errorText = ''
    let renderQueued = false

    function scheduleRender(): void {
      if (renderQueued) return
      renderQueued = true
      queueMicrotask(() => {
        renderQueued = false
        render()
      })
    }

    const stopVaultEvents = app.vault.on(
      'structure-change',
      scheduleRender,
    )

    async function listDir(dir: string): Promise<void> {
      const vault = app.vault
      await vault.whenReady()
      // Reading the directory is deliberately side-effect free: Vault owns it.
      vault.getChildren(dir)
    }

    async function refreshAll(force = false): Promise<void> {
      const vault = app.vault
      if (force) await vault.rebuild()
      else await vault.whenReady()
      render()
    }

    // FileManager 已完成文件操作和 metadata 协调；这里只收尾视图状态。
    function afterMutation(): void {
      errorText = ''
      editing = null
      render()
    }

    function targetDir(): string {
      if (!selectedPath) return ''
      const selected = app.vault.getEntry(selectedPath)
      if (!selected) return ''
      return selected.kind === 'folder'
        ? selected.path
        : dirname(selected.path)
    }

    function beginCreate(
      mode: 'create-file' | 'create-folder',
      dir: string,
    ): void {
      editing = { mode, dir }
      errorText = ''
      expanded.add(dir)
      void ensureListed(dir).then(render)
    }

    const toolbarEl = buildToolbar()
    const listEl = document.createElement('div')
    listEl.className = 'file-tree__list'
    const unregisterListDrop = dragManager.register(listEl, {
      accepts: (payload) =>
        payload.kind === 'vault-entry' && canMoveEntry(payload.entry, ''),
      resolve: () => ({ kind: 'move-vault-entry', targetDir: '' }),
      preview: (intent) =>
        listEl.classList.toggle(
          'file-tree__list--drop-target',
          intent?.kind === 'move-vault-entry',
        ),
      drop: (_intent, payload) => {
        if (payload.kind === 'vault-entry')
          void moveEntry(payload.entry, '')
      },
    })

    function render(): void {
      if (toolbarEl.parentElement !== el || listEl.parentElement !== el)
        el.replaceChildren(toolbarEl, listEl)
      renderList()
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
          onClick: () => beginCreate('create-file', targetDir()),
        },
        {
          node: FolderPlus,
          title: '新建文件夹',
          onClick: () => beginCreate('create-folder', targetDir()),
        },
        { node: RefreshCw, title: '刷新', onClick: () => void refreshAll(true) },
        {
          node: FolderOpen,
          title: '打开其他文件夹',
          onClick: () => app.requestVaultSwitch('local'),
        },
        {
          node: Database,
          title: '打开浏览器托管库',
          onClick: () => app.requestVaultSwitch('opfs'),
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
      await listDir(dir).catch(() => {})
    }

    async function revealPath(path: string): Promise<void> {
      const parts = path.split('/').filter(Boolean)
      let parent = ''
      await ensureListed(parent)
      for (const part of parts) {
        const current = joinPath(parent, part)
        expanded.add(current)
        await ensureListed(current)
        parent = current
      }
      if (app.vault.getEntry(path)) selectedPath = path
      render()
      queueMicrotask(() => {
        const row = [...el.querySelectorAll<HTMLElement>('.file-tree__row')]
          .find((candidate) => candidate.dataset.path === path)
        row?.scrollIntoView({ block: 'nearest' })
      })
    }

    function renderList(): void {
      const fragment = document.createDocumentFragment()
      if (errorText) {
        const err = document.createElement('div')
        err.className = 'file-tree__error'
        err.textContent = errorText
        fragment.appendChild(err)
      }
      if (editing && editing.mode !== 'rename' && editing.dir === '') {
        fragment.appendChild(buildInputRow(0))
      }
      appendDir(fragment, '', 0)
      listEl.replaceChildren(fragment)
    }

    function appendDir(
      list: DocumentFragment | HTMLElement,
      dir: string,
      depth: number,
    ): void {
      for (const entry of app.vault.getChildren(dir)) {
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
      row.dataset.path = entry.path
      row.classList.toggle(
        'file-tree__row--selected',
        selectedPath === entry.path,
      )
      row.style.paddingLeft = `${8 + depth * 14}px`
      row.draggable = true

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
        selectedPath = entry.path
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
      row.addEventListener('contextmenu', (event) => {
        event.stopPropagation()
        selectedPath = entry.path
        const dir = entry.kind === 'folder'
          ? entry.path
          : dirname(entry.path)
        const menu = new Menu()
        menu
          .addItem((item) =>
            item
              .setTitle('新建文件')
              .setIcon(FilePlus)
              .onClick(() => beginCreate('create-file', dir)),
          )
          .addItem((item) =>
            item
              .setTitle('新建文件夹')
              .setIcon(FolderPlus)
              .onClick(() => beginCreate('create-folder', dir)),
          )
        app.workspace.buildFileMenu(menu, entry)
        menu
          .addSeparator()
          .addItem((item) =>
            item
              .setTitle('重命名')
              .setIcon(Pencil)
              .onClick(() => {
                editing = { mode: 'rename', entry }
                errorText = ''
                render()
              }),
          )
          .addItem((item) =>
            item
              .setTitle('删除')
              .setIcon(Trash2)
              .setWarning(true)
              .onClick(() => handleDelete(entry)),
          )
        menu.showAtMouseEvent(event)
      })
      row.addEventListener('dragstart', (event) => {
        if (!event.dataTransfer) return
        setDraggedVaultEntry(dragManager, event.dataTransfer, entry)
        row.classList.add('file-tree__row--dragging')
      })
      row.addEventListener('dragend', () => {
        dragManager.clearSession()
        row.classList.remove('file-tree__row--dragging')
        el.querySelector('.file-tree__list--drop-target')?.classList.remove(
          'file-tree__list--drop-target',
        )
        el.querySelectorAll('.file-tree__row--drop-target').forEach((target) =>
          target.classList.remove('file-tree__row--drop-target'))
      })
      if (entry.kind === 'folder') {
        dragManager.register(row, {
          accepts: (payload) =>
            payload.kind === 'vault-entry' &&
            canMoveEntry(payload.entry, entry.path),
          resolve: () => ({
            kind: 'move-vault-entry',
            targetDir: entry.path,
          }),
          preview: (intent) =>
            row.classList.toggle(
              'file-tree__row--drop-target',
              intent?.kind === 'move-vault-entry',
            ),
          drop: (_intent, payload) => {
            if (payload.kind === 'vault-entry')
              void moveEntry(payload.entry, entry.path)
          },
        })
      }
      return row
    }

    async function moveEntry(source: VaultEntry, targetDir: string): Promise<void> {
      try {
        selectedPath = (await app.fileManager.moveEntry(source, targetDir)).path
        if (source.kind === 'folder') {
          expanded.clear()
        }
        expanded.add(targetDir)
        await refreshAll()
      } catch (err) {
        errorText = err instanceof Error ? err.message : String(err)
        render()
      }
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
      if (!editing) return
      if (!isValidName(name)) {
        errorText = `非法名称: "${name}"`
        render()
        return
      }
      try {
        if (editing.mode === 'rename' && renameTarget) {
          const newPath = joinPath(dirname(renameTarget.path), name)
          if (newPath !== renameTarget.path) {
            await app.fileManager.renameEntry(renameTarget, newPath)
            if (
              selectedPath === renameTarget.path ||
              selectedPath?.startsWith(`${renameTarget.path}/`)
            ) {
              selectedPath = newPath +
                selectedPath.slice(renameTarget.path.length)
            }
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
              for (const d of [...expanded]) {
                if (!app.vault.getEntry(d)) expanded.delete(d)
              }
            }
          }
          afterMutation()
        } else if (editing.mode === 'create-file') {
          await app.fileManager.createFile(joinPath(editing.dir, name))
          afterMutation()
        } else if (editing.mode === 'create-folder') {
          await app.fileManager.createFolder(joinPath(editing.dir, name))
          afterMutation()
        }
      } catch (err) {
        errorText = err instanceof Error ? err.message : String(err)
        render()
      }
    }

    async function handleDelete(entry: VaultEntry): Promise<void> {
      const hint = entry.kind === 'folder' ? '（含其中所有内容）' : ''
      if (!window.confirm(`删除 "${entry.path}"${hint}？`)) return
      try {
        await app.fileManager.removeEntry(entry)
        if (
          selectedPath === entry.path ||
          selectedPath?.startsWith(`${entry.path}/`)
        ) selectedPath = null
        expanded.delete(entry.path)
        afterMutation()
      } catch (err) {
        errorText = err instanceof Error ? err.message : String(err)
        render()
      }
    }

    render()
    void refreshAll()

    this.register(() => stopVaultEvents())
    this.register(unregisterListDrop)
    this.register(
      app.workspace.on('file-reveal', (path) => void revealPath(path)),
    )
  }

  getViewType(): string {
    return 'file-tree'
  }

}
