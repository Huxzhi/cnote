import { Link2 } from 'lucide'
import { ItemView } from '../../../components/ItemView.ts'
import type { WikiLinkInfo } from '../../../metadata/types.ts'
import { basename } from '../../../vault/adapters/VaultAdapter.ts'
import type { WorkspaceLeaf } from '../../../workspace/runtime.ts'
import { createMarkdownContextPreview } from '../editor/cm6/markdownContextPreview.ts'
import { Plugin } from '../../plugins.ts'

export class BacklinksView extends ItemView {
  private activePath: string | null = null
  private contextDisposers: Array<() => void> = []

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content backlinks-view'
    this.updateActivePath(this.app.workspace.activeLeaf)
    this.register(this.app.workspace.on('active-leaf-change', (active) => {
      if (this.updateActivePath(active)) this.render()
    }))
    const refresh = () => this.render()
    this.register(this.app.metadataCache.on('changed', refresh))
    this.register(this.app.metadataCache.on('deleted', refresh))
    this.register(this.app.metadataCache.on('resolved', refresh))
    this.render()
  }

  getViewType(): string {
    return 'backlinks'
  }

  getDisplayText(): string {
    return '双链'
  }

  private render(): void {
    this.disposeContexts()
    const el = this.contentEl
    el.innerHTML = ''
    const path = this.activePath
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

    const backlinks = this.app.metadataCache.getBacklinksForFile(path)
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
      const source = document.createElement('section')
      source.className = 'backlinks-view__source'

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
      row.addEventListener('click', () =>
        this.app.workspace.openFile(sourcePath),
      )
      source.appendChild(row)

      const contexts = document.createElement('div')
      contexts.className = 'backlinks-view__contexts'
      for (const link of links)
        contexts.appendChild(this.renderContext(sourcePath, link))
      source.appendChild(contexts)
      el.appendChild(source)
    }
  }

  private renderContext(sourcePath: string, link: WikiLinkInfo): HTMLElement {
    const context = document.createElement('div')
    context.className = 'backlinks-view__context'
    context.title = sourcePath
    const preview = createMarkdownContextPreview(context, {
      context: link.context,
      resolveLink: (target) => this.app.metadataCache.resolveLink(target),
      openLink: async (path) => {
        await this.app.workspace.openFile(path)
      },
      openSource: async () => {
        await this.app.workspace.openFile(sourcePath)
      },
    })
    this.contextDisposers.push(() => preview.destroy())
    return context
  }

  override onClose(): void {
    this.disposeContexts()
  }

  private disposeContexts(): void {
    for (const dispose of this.contextDisposers.splice(0)) dispose()
  }

  private updateActivePath(leaf: WorkspaceLeaf | null): boolean {
    if (!leaf || leaf.getViewType() !== 'markdown') return false
    const path = (leaf.getViewData() as { path?: unknown } | null)?.path
    if (typeof path !== 'string' || path === '' || path === this.activePath)
      return false
    this.activePath = path
    return true
  }
}

export class BacklinksPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands"],
    vaultPaths: ['**'],

    id: 'backlinks',
    name: '双链',
    description: '显示链接到最近激活 Markdown 文件的页面。',
  }

  onload(): void {
    this.registerView('backlinks', (leaf) => new BacklinksView(leaf), Link2)

    const workspace = this.app.workspace
    if (!workspace.listLeaves().some((leaf) => leaf.view.type === 'backlinks')) {
      workspace.createLeaf(
        { type: 'backlinks', title: '双链', state: null },
        { region: 'right' },
      )
    }
  }

}
