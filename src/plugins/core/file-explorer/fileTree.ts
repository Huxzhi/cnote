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
import {
  dirname,
  findAvailableName,
  isValidName,
  joinPath,
  withDefaultExtension,
} from '../../../vault/adapters/VaultAdapter.ts'
import type { VaultFolderNode } from '../../../vault/vault.ts'
import type { WorkspaceLeaf } from '../../../workspace/runtime.ts'
import {
  setDraggedVaultEntry,
} from '../../../drag/vaultEntry.ts'

type Editing =
  | { mode: 'create-file' | 'create-folder'; dir: string }
  | { mode: 'rename'; entry: VaultEntry }
  | null

interface FolderElements {
  row: HTMLElement
  icon: HTMLElement
  children: HTMLElement
  rendered: boolean
}

export function displayFileTreeName(
  entry: Pick<VaultEntry, 'kind' | 'name'>,
): string {
  return entry.kind === 'file' && entry.name.length > 3
    ? entry.name.replace(/\.md$/i, '')
    : entry.name
}

function icon(node: IconNode): SVGElement {
  const el = createLucideElement(node)
  el.setAttribute('width', '14')
  el.setAttribute('height', '14')
  return el
}

// 文件树从 Vault.root 开始沿 children 渲染；视图只持久化展开路径等 UI 状态。
export class FileTreeView extends ItemView {
  private readonly expandedPaths = new Set<string>()
  private downloadedOnly = false
  private renderTree: (() => void) | null = null
  private revealTree: ((path: string) => Promise<boolean>) | null = null

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    const app = this.app
    const view = this
    const hasRemoteFiles = app.vault.getFileTreeStatus().hasRemoteFiles
    this.contentEl.className = 'workspace-view-content file-tree'
    const el = this.contentEl
    const dragManager = app.dragManager

    const expanded = this.expandedPaths
    let selectedPath: string | null = null
    let editing: Editing = null
    let errorText = ''
    let renderQueued = false
    const rowsByPath = new Map<string, HTMLElement>()
    const foldersByPath = new Map<string, FolderElements>()

    function persistExpandedPaths(): void {
      leaf.setViewData(view.getState())
    }

    function reconcileExpandedPaths(): void {
      let changed = false
      for (const path of [...expanded]) {
        if (app.vault.getEntry(path)?.kind === 'folder') continue
        expanded.delete(path)
        changed = true
      }
      if (changed) persistExpandedPaths()
    }

    function scheduleRender(): void {
      if (renderQueued) return
      renderQueued = true
      queueMicrotask(() => {
        renderQueued = false
        reconcileExpandedPaths()
        render()
      })
    }

    const stopVaultEvents = app.vault.on(
      'structure-change',
      scheduleRender,
    )

    async function refreshAll(force = false): Promise<void> {
      const vault = app.vault
      try {
        errorText = ''
        if (force) {
          await vault.refreshFileTree()
        } else await vault.whenReady()
      } catch (error) {
        errorText = `刷新失败，已保留现有目录：${error instanceof Error ? error.message : String(error)}`
      } finally {
        render()
      }
    }

    function renderAfterMutation(): void {
      errorText = ''
      reconcileExpandedPaths()
      persistExpandedPaths()
      render()
    }

    // FileManager 已完成文件操作和 metadata 协调；这里只收尾视图状态。
    function afterMutation(): void {
      editing = null
      renderAfterMutation()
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
      if (dir) expanded.add(dir)
      persistExpandedPaths()
      render()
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
      if (hasRemoteFiles) {
        const label = document.createElement('label')
        label.className = 'file-tree__filter'
        const input = document.createElement('input')
        input.type = 'checkbox'
        input.dataset.downloadedOnly = ''
        input.addEventListener('change', () => {
          view.downloadedOnly = input.checked
          persistExpandedPaths()
          render()
        })
        label.append(input, '只看已下载')
        bar.append(label)
      }
      return bar
    }

    async function revealTreePath(path: string): Promise<boolean> {
      let entry = app.vault.getEntry(path)
      if (!entry) {
        await app.vault.whenReady()
        entry = app.vault.getEntry(path)
      }
      if (!entry) return false
      if (view.downloadedOnly && !app.vault.isFileDownloaded(path)) {
        view.downloadedOnly = false
        persistExpandedPaths()
        render()
      }
      const expandedSize = expanded.size
      const parents: string[] = []
      let parent = entry.parent
      while (parent && parent.path !== '') {
        expanded.add(parent.path)
        parents.push(parent.path)
        parent = parent.parent
      }
      for (const parentPath of parents.reverse()) {
        updateFolder(parentPath, true)
      }
      if (entry.kind === 'folder') updateFolder(entry.path, true)
      selectPath(path)
      if (expanded.size !== expandedSize) persistExpandedPaths()
      queueMicrotask(() => {
        rowsByPath.get(path)?.scrollIntoView({ block: 'nearest' })
      })
      return true
    }

    function renderList(): void {
      rowsByPath.clear()
      foldersByPath.clear()
      const fragment = document.createDocumentFragment()
      const filter = toolbarEl.querySelector<HTMLInputElement>('[data-downloaded-only]')
      if (filter) filter.checked = view.downloadedOnly
      const treeStatus = app.vault.getFileTreeStatus()
      if (hasRemoteFiles && (navigator.onLine === false || treeStatus.refreshFailed)) {
        const status = document.createElement('div')
        status.className = 'file-tree__offline'
        status.setAttribute('role', 'status')
        status.textContent = navigator.onLine === false
          ? (treeStatus.hasSavedRemoteTree ? '离线，展示上次同步目录' : '离线，仅展示本地文件')
          : '远端目录刷新失败，展示上次同步目录及本地文件'
        fragment.append(status)
      }
      if (errorText) {
        const err = document.createElement('div')
        err.className = 'file-tree__error'
        err.textContent = errorText
        fragment.appendChild(err)
      }
      if (editing && editing.mode !== 'rename' && editing.dir === '') {
        fragment.appendChild(buildInputRow(0))
      }
      appendDir(fragment, app.vault.root, 0)
      listEl.replaceChildren(fragment)
    }

    function appendDir(
      list: DocumentFragment | HTMLElement,
      folder: VaultFolderNode,
      depth: number,
    ): void {
      for (const entry of folder.children) {
        if (hasRemoteFiles && view.downloadedOnly && !app.vault.isFileDownloaded(entry.path)) continue
        if (
          entry.kind === 'file' &&
          editing?.mode === 'rename' &&
          editing.entry.path === entry.path
        ) {
          list.appendChild(buildInputRow(depth, entry))
          continue
        }
        if (entry.kind === 'folder') list.appendChild(buildFolder(entry, depth))
        else list.appendChild(buildRow(entry, depth))
      }
    }

    function toggleFolder(path: string): void {
      updateFolder(path, !expanded.has(path))
      persistExpandedPaths()
    }

    function updateFolder(path: string, open: boolean): void {
      const folder = app.vault.getEntry(path)
      const elements = foldersByPath.get(path)
      if (!elements || folder?.kind !== 'folder') return
      if (open) expanded.add(path)
      else expanded.delete(path)
      elements.icon.replaceChildren(icon(open ? ChevronDown : ChevronRight))
      if (open && !elements.rendered) {
        appendFolderContents(elements.children, folder)
        elements.rendered = true
      }
      elements.children.hidden = !open
    }

    function appendFolderContents(
      container: HTMLElement,
      folder: VaultFolderNode,
    ): void {
      const depth = Number(container.dataset.depth ?? '0')
      if (
        editing &&
        editing.mode !== 'rename' &&
        editing.dir === folder.path
      ) {
        container.appendChild(buildInputRow(depth))
      }
      appendDir(container, folder, depth)
    }

    function buildFolder(entry: VaultFolderNode, depth: number): HTMLElement {
      const group = document.createElement('div')
      group.className = 'file-tree__folder'
      group.dataset.path = entry.path
      const row =
        editing?.mode === 'rename' && editing.entry.path === entry.path
          ? buildInputRow(depth, entry)
          : buildRow(entry, depth)
      const folderIcon = row.querySelector<HTMLElement>(
        '.file-tree__folder-icon',
      )!
      const children = document.createElement('div')
      children.className = 'file-tree__children'
      children.dataset.depth = String(depth + 1)
      const open = expanded.has(entry.path)
      const elements: FolderElements = {
        row,
        icon: folderIcon,
        children,
        rendered: false,
      }
      foldersByPath.set(entry.path, elements)
      group.append(row, children)
      if (open) {
        appendFolderContents(children, entry)
        elements.rendered = true
      }
      children.hidden = !open
      return group
    }

    function selectPath(path: string): void {
      if (selectedPath === path) return
      if (selectedPath) {
        rowsByPath.get(selectedPath)?.classList.remove(
          'file-tree__row--selected',
        )
      }
      selectedPath = path
      rowsByPath.get(path)?.classList.add('file-tree__row--selected')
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
      rowsByPath.set(entry.path, row)

      if (entry.kind === 'folder') {
        const folderIcon = document.createElement('span')
        folderIcon.className = 'file-tree__folder-icon'
        folderIcon.setAttribute('aria-hidden', 'true')
        folderIcon.appendChild(
          icon(expanded.has(entry.path) ? ChevronDown : ChevronRight),
        )
        row.appendChild(folderIcon)
      } else {
        const spacer = document.createElement('span')
        spacer.className = 'file-tree__spacer'
        row.appendChild(spacer)
      }

      const name = document.createElement('span')
      name.className = 'file-tree__name'
      name.textContent = displayFileTreeName(entry)
      row.appendChild(name)
      if (hasRemoteFiles && entry.kind === 'file') {
        const status = document.createElement('span')
        status.className = 'file-tree__availability'
        status.textContent = app.vault.isFileDownloaded(entry.path) ? '已下载' : '仅远端'
        row.append(status)
      }

      row.addEventListener('click', (event) => {
        selectPath(entry.path)
        if (entry.kind === 'folder') {
          if (!(event.target instanceof Element && event.target.closest('.file-tree__folder-icon')) &&
            app.workspace.openFolderNote(entry.path)) return
          toggleFolder(entry.path)
        } else {
          app.workspace.openFile(entry.path)
        }
      })
      row.addEventListener('contextmenu', (event) => {
        event.stopPropagation()
        selectPath(entry.path)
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
        if (targetDir) expanded.add(targetDir)
        persistExpandedPaths()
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
      const editSession = editing
      const row = document.createElement('div')
      row.className = 'file-tree__input-row'
      row.style.paddingLeft = `${8 + depth * 14}px`
      if (renameTarget?.kind === 'folder') {
        const folderIcon = document.createElement('span')
        folderIcon.className = 'file-tree__folder-icon'
        folderIcon.setAttribute('aria-hidden', 'true')
        folderIcon.appendChild(
          icon(expanded.has(renameTarget.path) ? ChevronDown : ChevronRight),
        )
        row.appendChild(folderIcon)
      } else {
        const spacer = document.createElement('span')
        spacer.className = 'file-tree__spacer'
        spacer.setAttribute('aria-hidden', 'true')
        row.appendChild(spacer)
      }
      const input = document.createElement('input')
      input.type = 'text'
      input.className = 'file-tree__input'
      if (renameTarget) input.value = renameTarget.name
      else if (editing?.mode === 'create-file') {
        const dir = editing.dir
        input.value = findAvailableName('未命名.md', (name) =>
          app.vault.getEntry(joinPath(dir, name)) !== null)
      }
      row.appendChild(input)
      const submit = (): void => {
        if (!editSession || editing !== editSession) return
        void confirmInput(editSession, input.value.trim(), renameTarget)
      }
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          if (e.isComposing) return
          e.preventDefault()
          e.stopPropagation()
          submit()
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          editing = null
          errorText = ''
          render()
        }
      })
      input.addEventListener('blur', () => {
        // 成功或失败后的 render 已经替换了旧输入框，不再处理它的 blur。
        if (!input.isConnected || editing !== editSession) return
        submit()
      })
      queueMicrotask(() => {
        input.focus()
        input.select()
      })
      return row
    }

    async function confirmInput(
      editSession: Exclude<Editing, null>,
      name: string,
      renameTarget?: VaultEntry,
    ): Promise<void> {
      if (editing !== editSession) return
      if (!isValidName(name)) {
        errorText = `非法名称: "${name}"`
        render()
        return
      }
      try {
        if (editSession.mode === 'rename' && renameTarget) {
          const newPath = joinPath(dirname(renameTarget.path), name)
          if (
            newPath !== renameTarget.path &&
            app.vault.getEntry(newPath)
          ) {
            errorText = `同一文件夹下已存在："${name}"`
            render()
            return
          }
          // 文件操作会触发 structure-change。先结束本次编辑，避免异步操作
          // 尚未返回时重绘出第二个输入框。
          editing = null
          if (newPath !== renameTarget.path) {
            const renamed = await app.fileManager.renameEntry(renameTarget, newPath)
            if (renamed.path !== newPath) return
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
          renderAfterMutation()
        } else if (editSession.mode === 'create-file') {
          const fileName = withDefaultExtension(name, 'md')
          const path = joinPath(editSession.dir, fileName)
          if (app.vault.getEntry(path)) {
            errorText = `同一文件夹下已存在："${fileName}"`
            render()
            return
          }
          editing = null
          await app.fileManager.createFile(path)
          renderAfterMutation()
        } else if (editSession.mode === 'create-folder') {
          const path = joinPath(editSession.dir, name)
          if (app.vault.getEntry(path)) {
            errorText = `同一文件夹下已存在："${name}"`
            render()
            return
          }
          editing = null
          await app.fileManager.createFolder(path)
          renderAfterMutation()
        }
      } catch (err) {
        // 失败时恢复原输入；若用户已经开始另一项编辑，则保留新的编辑。
        if (!editing) editing = editSession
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

    this.renderTree = render
    this.revealTree = revealTreePath
    render()
    void refreshAll()

    this.register(() => stopVaultEvents())
    this.register(app.vault.on('resolved', scheduleRender))
    window.addEventListener('online', scheduleRender)
    window.addEventListener('offline', scheduleRender)
    this.register(() => {
      window.removeEventListener('online', scheduleRender)
      window.removeEventListener('offline', scheduleRender)
    })
    this.register(unregisterListDrop)
  }

  getViewType(): string {
    return 'file-tree'
  }

  override setState(state: unknown): void {
    this.downloadedOnly = isRecord(state) && state.downloadedOnly === true
    this.expandedPaths.clear()
    if (isRecord(state) && Array.isArray(state.expanded)) {
      for (const path of state.expanded.slice(0, 5_000)) {
        if (typeof path !== 'string' || !path) continue
        if (this.app.vault.getEntry(path)?.kind === 'folder')
          this.expandedPaths.add(path)
      }
    }
    this.renderTree?.()
  }

  override getState(): unknown {
    return { expanded: [...this.expandedPaths].sort(), downloadedOnly: this.downloadedOnly }
  }

  revealPath(path: string): Promise<boolean> {
    return this.revealTree?.(path) ?? Promise.resolve(false)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
