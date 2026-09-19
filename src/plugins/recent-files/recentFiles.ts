import { History } from 'lucide'
import { ItemView } from '../../components/ItemView.ts'
import { basename, dirname } from '../../vault/adapters/VaultAdapter.ts'
import type { WorkspaceLeaf } from '../../workspace/runtime.ts'
import { Plugin } from '../plugins.ts'

export class RecentFilesView extends ItemView {
  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content recent-files'
    const el = this.contentEl
    const listEl = document.createElement('div')
    listEl.className = 'recent-files__list'
    el.appendChild(listEl)

    const render = () => {
      listEl.replaceChildren()
      const recent =
        this.app.getPluginApi<RecentFilesApi>('recent-files')?.getPaths() ?? []
      if (recent.length === 0) {
        listEl.textContent = '还没有打开过文件'
        listEl.classList.add('recent-files__list--empty')
        return
      }
      listEl.classList.remove('recent-files__list--empty')
      for (const path of recent) {
        const row = document.createElement('div')
        row.className = 'recent-files__row'
        row.title = path
        const directory = dirname(path)
        if (directory !== '') {
          const directoryEl = document.createElement('span')
          directoryEl.className = 'recent-files__directory'
          directoryEl.textContent = directory
          row.appendChild(directoryEl)
        }
        const filenameEl = document.createElement('span')
        filenameEl.className = 'recent-files__filename'
        filenameEl.textContent = `/${basename(path)}`
        row.appendChild(filenameEl)
        row.addEventListener('click', () => this.app.workspace.openFile(path))
        listEl.appendChild(row)
      }
    }

    const api = this.app.getPluginApi<RecentFilesApi>('recent-files')
    if (api) this.register(api.onChange(render))
    render()
  }

  getViewType(): string {
    return 'recent-files'
  }
}

export interface RecentFilesApi {
  getPaths(): readonly string[]
  onChange(render: () => void): () => void
}

const MAX_RECENT = 20

// 演示插件：记录打开过的 Markdown 文件，持久化到 .cnote/plugins/recent-files/data.json。
export class RecentFilesPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands"],
    vaultPaths: ['**'],

    id: 'recent-files',
    name: '最近文件',
    description: '记录打开过的 Markdown 文件，点击可重新打开。',
  }

  private paths: string[] = []
  private renderers = new Set<() => void>()

  async onload(): Promise<void> {
    this.paths = (await this.loadData<string[]>()) ?? []
    this.registerApi<RecentFilesApi>({
      getPaths: () => this.paths,
      onChange: (render) => {
        this.renderers.add(render)
        return () => this.renderers.delete(render)
      },
    })
    this.registerView(
      'recent-files',
      (leaf) => new RecentFilesView(leaf),
      History,
    )

    this.register(
      this.app.workspace.on('active-leaf-change', (leaf) => {
        if (!leaf || leaf.getViewType() !== 'markdown') return
        const path = (leaf.getViewData() as { path?: string } | null)?.path
        if (!path) return
        this.paths = [path, ...this.paths.filter((p) => p !== path)].slice(
          0,
          MAX_RECENT,
        )
        for (const render of this.renderers) render()
        void this.saveData(this.paths) // 持久化到 vault
      }),
    )

    // 右侧栏没有本视图的 leaf 时补一个
    const ws = this.app.workspace
    if (!ws.listLeaves().some((l) => l.view.type === 'recent-files')) {
      ws.createLeaf(
        { type: 'recent-files', title: '最近文件' },
        { region: 'right' },
      )
    }
  }
}
