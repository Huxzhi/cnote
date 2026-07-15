import { View } from '../../../components/View.ts'
import type { CachedMarkdown } from '../../../metadata/metadataCache.ts'
import type { Vault } from '../../../vault/vault.ts'
import type { WorkspaceLeaf } from '../../../workspace/workspace.ts'
import { Plugin } from '../../plugins.ts'

const SEARCH_DELAY = 150
const MAX_RESULTS = 200
const SEARCH_CONCURRENCY = 6

export interface SearchResult {
  path: string
  line: number | null
  text: string
  kind: 'path' | 'content'
}

export interface SearchPluginApi {
  openTag(tag: string): void
}

interface SearchViewContext {
  search(query: string, signal: AbortSignal): Promise<SearchResult[]>
  onChange(callback: () => void): () => void
  openFile(path: string): void
}

export class SearchView extends View {
  private readonly context: SearchViewContext
  private readonly inputEl: HTMLInputElement
  private readonly statusEl: HTMLElement
  private readonly resultsEl: HTMLElement
  private query = ''
  private timer: ReturnType<typeof setTimeout> | null = null
  private controller: AbortController | null = null

  constructor(leaf: WorkspaceLeaf, context: SearchViewContext) {
    super(leaf)
    this.context = context
    this.containerEl.className = 'workspace-view search-view'

    const header = document.createElement('div')
    header.className = 'search-view__header'
    this.inputEl = document.createElement('input')
    this.inputEl.className = 'search-view__input'
    this.inputEl.type = 'search'
    this.inputEl.placeholder = '搜索所有 Markdown 文件…'
    this.inputEl.autocomplete = 'off'
    this.inputEl.spellcheck = false
    this.inputEl.addEventListener('input', () => {
      this.query = this.inputEl.value
      this.leaf.setViewData({ query: this.query })
      this.scheduleSearch()
    })
    header.appendChild(this.inputEl)

    this.statusEl = document.createElement('div')
    this.statusEl.className = 'search-view__status'
    this.resultsEl = document.createElement('div')
    this.resultsEl.className = 'search-view__results'
    this.containerEl.append(header, this.statusEl, this.resultsEl)
    this.register(context.onChange(() => this.scheduleSearch(0)))
  }

  getViewType(): string {
    return 'search'
  }

  getDisplayText(): string {
    return '搜索'
  }

  setState(state: unknown): void {
    const query = (state as { query?: unknown } | null)?.query
    this.query = typeof query === 'string' ? query : ''
    this.inputEl.value = this.query
    this.scheduleSearch(0)
  }

  getState(): unknown {
    return { query: this.query }
  }

  onActivate(): void {
    if (!this.query) this.focusSearch()
  }

  onClose(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.controller?.abort()
  }

  focusSearch(): void {
    this.inputEl.focus()
    this.inputEl.select()
  }

  searchTag(tag: string): void {
    this.query = `tag:#${tag}`
    this.inputEl.value = this.query
    this.leaf.setViewData({ query: this.query })
    this.scheduleSearch(0)
  }

  private scheduleSearch(delay = SEARCH_DELAY): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.controller?.abort()
    const query = this.query.trim()
    if (!query) {
      this.statusEl.textContent = '输入关键词搜索文件名和正文'
      this.resultsEl.innerHTML = ''
      return
    }
    this.statusEl.textContent = '正在搜索…'
    this.timer = setTimeout(() => {
      this.timer = null
      void this.runSearch(query)
    }, delay)
  }

  private async runSearch(query: string): Promise<void> {
    const controller = new AbortController()
    this.controller = controller
    try {
      const results = await this.context.search(query, controller.signal)
      if (controller.signal.aborted || query !== this.query.trim()) return
      this.renderResults(query, results)
    } catch (error) {
      if (controller.signal.aborted) return
      this.statusEl.textContent = error instanceof Error
        ? `搜索失败：${error.message}`
        : '搜索失败'
    }
  }

  private renderResults(query: string, results: SearchResult[]): void {
    this.resultsEl.innerHTML = ''
    this.statusEl.textContent = results.length >= MAX_RESULTS
      ? `显示前 ${MAX_RESULTS} 条结果`
      : `${results.length} 条结果`
    for (const result of results) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'search-view__result'
      button.title = result.line === null
        ? result.path
        : `${result.path}:${result.line + 1}`
      const path = document.createElement('span')
      path.className = 'search-view__path'
      path.textContent = result.line === null
        ? result.path
        : `${result.path} · ${result.line + 1}`
      const text = document.createElement('span')
      text.className = 'search-view__text'
      appendHighlightedText(text, result.text, query)
      button.appendChild(path)
      if (result.kind === 'content' || result.text !== result.path)
        button.appendChild(text)
      button.addEventListener('click', () => this.context.openFile(result.path))
      this.resultsEl.appendChild(button)
    }
  }
}

export class SearchPlugin extends Plugin {
  static manifest = {
    id: 'search',
    name: '搜索',
    description: '按需搜索 Vault 中所有 Markdown 文件的文件名和正文。',
  }

  private renderers = new Set<() => void>()
  private searchLeafId: string | null = null

  onload(): void {
    this.registerView(
      'search',
      (leaf) => new SearchView(leaf, {
        search: (query, signal) => {
          const vault = this.app.getVault()
          if (!vault) return Promise.resolve([])
          return searchMarkdownFiles(
            vault,
            this.app.metadataCache.getMarkdownFiles(),
            query,
            signal,
          )
        },
        onChange: (render) => {
          this.renderers.add(render)
          return () => this.renderers.delete(render)
        },
        openFile: (path) => this.app.openFile(path),
      }),
    )

    const refresh = () => {
      for (const render of this.renderers) render()
    }
    this.register(this.app.metadataCache.on('changed', refresh))
    this.register(this.app.metadataCache.on('deleted', refresh))
    this.register(this.app.metadataCache.on('resolved', refresh))
    this.registerApi<SearchPluginApi>({
      openTag: (tag) => this.openTag(tag),
    })

    const workspace = this.app.workspace
    const existing = workspace.listLeaves().find(
      (leaf) => leaf.view.type === 'search',
    )
    const placeholder = workspace.listLeaves().find(
      (leaf) =>
        leaf.region === 'left' &&
        leaf.view.type === 'placeholder' &&
        leaf.view.title === 'Search',
    )
    if (existing) {
      this.searchLeafId = existing.id
    } else if (placeholder) {
      workspace.updateLeafView(placeholder.id, {
        type: 'search',
        title: '搜索',
        state: { query: '' },
      })
      this.searchLeafId = placeholder.id
    } else {
      this.searchLeafId = workspace.createLeaf(
        { type: 'search', title: '搜索', state: { query: '' } },
        { region: 'left' },
      )
    }

    this.addCommand({
      id: 'open',
      name: '搜索所有文件',
      hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'f' }],
      callback: () => this.openSearch(),
    })
  }

  private openSearch(): void {
    if (!this.searchLeafId) return
    this.app.workspace.setActiveLeaf(this.searchLeafId)
    const view = this.app.workspace.getOrCreateViewInstance(this.searchLeafId)
    if (view instanceof SearchView) view.focusSearch()
  }

  private openTag(tag: string): void {
    if (!this.searchLeafId) return
    this.app.workspace.setActiveLeaf(this.searchLeafId)
    const view = this.app.workspace.getOrCreateViewInstance(this.searchLeafId)
    if (view instanceof SearchView) view.searchTag(tag)
  }
}

export async function searchMarkdownFiles(
  vault: Vault,
  files: ReadonlyArray<Pick<CachedMarkdown, 'path'> & { tags?: readonly string[] }>,
  query: string,
  signal: AbortSignal,
  maxResults = MAX_RESULTS,
  concurrency = SEARCH_CONCURRENCY,
): Promise<SearchResult[]> {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle || signal.aborted) return []
  const ordered = [...files].sort((a, b) => a.path.localeCompare(b.path))
  const tag = parseTagQuery(query)
  if (tag !== null) {
    return ordered
      .filter((file) => file.tags?.some(
        (candidate) => candidate === tag || candidate.startsWith(`${tag}/`),
      ))
      .slice(0, maxResults)
      .map((file) => ({
        path: file.path,
        line: null,
        text: file.path,
        kind: 'path',
      }))
  }
  const results: SearchResult[] = []
  const batchSize = Math.max(1, concurrency)
  for (let start = 0; start < ordered.length; start += batchSize) {
    if (signal.aborted || results.length >= maxResults) break
    const batch = ordered.slice(start, start + batchSize)
    const matches = await Promise.all(batch.map(async (file) => {
      const fileResults: SearchResult[] = []
      if (file.path.toLocaleLowerCase().includes(needle)) {
        fileResults.push({
          path: file.path,
          line: null,
          text: file.path,
          kind: 'path',
        })
      }
      try {
        const content = await vault.read(file.path)
        if (!signal.aborted)
          fileResults.push(...findContentMatches(file.path, content, needle))
      } catch {
        // Metadata 与刚删除的文件短暂不同步时跳过该文件。
      }
      return fileResults
    }))
    for (const fileResults of matches) {
      results.push(...fileResults.slice(0, maxResults - results.length))
      if (results.length >= maxResults) break
    }
  }
  return signal.aborted ? [] : results
}

function parseTagQuery(query: string): string | null {
  const match = /^tag:\s*#?([^\s#]+)$/i.exec(query.trim())
  return match?.[1] ?? null
}

function findContentMatches(
  path: string,
  content: string,
  needle: string,
): SearchResult[] {
  const results: SearchResult[] = []
  let line = 0
  let start = 0
  while (start <= content.length) {
    const end = content.indexOf('\n', start)
    const lineEnd = end === -1 ? content.length : end
    const text = content.slice(start, lineEnd).replace(/\r$/, '')
    if (text.toLocaleLowerCase().includes(needle)) {
      results.push({
        path,
        line,
        text: compactSnippet(text),
        kind: 'content',
      })
    }
    if (end === -1) break
    start = end + 1
    line++
  }
  return results
}

function compactSnippet(text: string): string {
  const compact = text.trim().replace(/\s+/g, ' ')
  return compact.length <= 180 ? compact : `${compact.slice(0, 177)}…`
}

function appendHighlightedText(
  container: HTMLElement,
  text: string,
  query: string,
): void {
  const lower = text.toLocaleLowerCase()
  const needle = query.toLocaleLowerCase()
  let start = 0
  while (start < text.length) {
    const index = lower.indexOf(needle, start)
    if (index === -1) {
      container.append(document.createTextNode(text.slice(start)))
      return
    }
    if (index > start)
      container.append(document.createTextNode(text.slice(start, index)))
    const mark = document.createElement('mark')
    mark.textContent = text.slice(index, index + needle.length)
    container.appendChild(mark)
    start = index + needle.length
  }
}
