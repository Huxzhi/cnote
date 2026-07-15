import { View } from '../../../components/View.ts'
import type { BacklinkData } from '../../../metadata/metadataCache.ts'
import { basename } from '../../../vault/vault.ts'
import type { WorkspaceLeaf } from '../../../workspace/workspace.ts'
import { Plugin } from '../../plugins.ts'

interface BacklinksViewContext {
  getActivePath(): string | null
  getBacklinks(path: string): BacklinkData
  onChange(callback: () => void): () => void
  openFile(path: string): void
}

export class BacklinksView extends View {
  private readonly context: BacklinksViewContext

  constructor(leaf: WorkspaceLeaf, context: BacklinksViewContext) {
    super(leaf)
    this.context = context
    this.containerEl.className = 'workspace-view backlinks-view'
    this.register(context.onChange(() => this.render()))
    this.render()
  }

  getViewType(): string {
    return 'backlinks'
  }

  getDisplayText(): string {
    return '双链'
  }

  private render(): void {
    const el = this.containerEl
    el.innerHTML = ''
    const path = this.context.getActivePath()
    if (!path) {
      el.classList.add('backlinks-view--empty')
      const empty = document.createElement('div')
      empty.className = 'backlinks-view__message'
      empty.textContent = '打开 Markdown 文件后显示双链'
      el.appendChild(empty)
      return
    }
    el.classList.remove('backlinks-view--empty')

    const header = document.createElement('div')
    header.className = 'backlinks-view__header'
    header.textContent = `链接到 ${basename(path)}`
    header.title = path
    el.appendChild(header)

    const backlinks = this.context.getBacklinks(path)
    const sources = [...backlinks.sources.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    )
    if (sources.length === 0) {
      el.classList.add('backlinks-view--empty')
      const empty = document.createElement('div')
      empty.className = 'backlinks-view__message'
      empty.textContent = '暂无反向链接'
      el.appendChild(empty)
      return
    }

    el.classList.remove('backlinks-view--empty')
    for (const [sourcePath, links] of sources) {
      const row = document.createElement('button')
      row.type = 'button'
      row.className = 'backlinks-view__row'
      row.title = sourcePath

      const name = document.createElement('span')
      name.className = 'backlinks-view__name'
      name.textContent = basename(sourcePath)
      const count = document.createElement('span')
      count.className = 'backlinks-view__count'
      count.textContent = String(links.length)
      row.append(name, count)
      row.addEventListener('click', () => this.context.openFile(sourcePath))
      el.appendChild(row)
    }
  }
}

export class BacklinksPlugin extends Plugin {
  static manifest = {
    id: 'backlinks',
    name: '双链',
    description: '显示链接到最近激活 Markdown 文件的页面。',
  }

  private activePath: string | null = null
  private renderers = new Set<() => void>()

  onload(): void {
    this.updateActivePath(this.app.workspace.activeLeaf)
    this.registerView(
      'backlinks',
      (leaf) =>
        new BacklinksView(leaf, {
          getActivePath: () => this.activePath,
          getBacklinks: (path) =>
            this.app.metadataCache.getBacklinksForFile(path),
          onChange: (render) => {
            this.renderers.add(render)
            return () => this.renderers.delete(render)
          },
          openFile: (path) => this.app.openFile(path),
        }),
    )

    this.register(
      this.app.workspace.on('active-leaf-change', (leaf) => {
        if (!this.updateActivePath(leaf)) return
        this.render()
      }),
    )
    const refresh = () => this.render()
    this.register(this.app.metadataCache.on('changed', refresh))
    this.register(this.app.metadataCache.on('deleted', refresh))
    this.register(this.app.metadataCache.on('resolved', refresh))

    const workspace = this.app.workspace
    if (!workspace.listLeaves().some((leaf) => leaf.view.type === 'backlinks')) {
      workspace.createLeaf(
        { type: 'backlinks', title: '双链', state: null },
        { region: 'right' },
      )
    }
  }

  private updateActivePath(leaf: WorkspaceLeaf | null): boolean {
    if (!leaf || leaf.getViewType() !== 'markdown') return false
    const path = (leaf.getViewData() as { path?: unknown } | null)?.path
    if (typeof path !== 'string' || path === '' || path === this.activePath)
      return false
    this.activePath = path
    return true
  }

  private render(): void {
    for (const render of this.renderers) render()
  }
}
