import { Tags } from 'lucide'
import { ItemView } from '../../../components/ItemView.ts'
import type { CachedMetadata } from '../../../metadata/metadataCache.ts'
import type { WorkspaceLeaf } from '../../../workspace/runtime.ts'
import type { SearchPluginApi } from '../search/search.ts'
import { Plugin } from '../../plugins.ts'
import { createInlineTagExtension } from './cm6/inlineTagExtension.ts'

export interface TagTreeNode {
  name: string
  tag: string
  directCount: number
  count: number
  children: TagTreeNode[]
}

interface MutableTagNode {
  name: string
  tag: string
  directFiles: Set<string>
  files: Set<string>
  children: Map<string, MutableTagNode>
}

export class TagsView extends ItemView {
  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content tags-view'
    const refresh = () => this.render()
    this.register(this.app.metadataCache.on('changed', refresh))
    this.register(this.app.metadataCache.on('deleted', refresh))
    this.register(this.app.metadataCache.on('resolved', refresh))
    this.render()
  }

  getViewType(): string {
    return 'tags'
  }

  getDisplayText(): string {
    return '标签'
  }

  private render(): void {
    const el = this.contentEl
    el.innerHTML = ''
    const tags = buildTagTree(this.app.metadataCache.values())
    if (tags.length === 0) {
      el.classList.add('tags-view--empty')
      el.textContent = '暂无标签'
      return
    }
    el.classList.remove('tags-view--empty')
    const tree = document.createElement('div')
    tree.className = 'tags-view__tree'
    for (const node of tags)
      tree.appendChild(renderTagNode(node, 0, (tag) =>
        this.app.getPluginApi<SearchPluginApi>('search')?.openTag(tag)))
    el.appendChild(tree)
  }
}

export class TagsPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands","editor.extension"],
    vaultPaths: ['**'],
    dependencies: { 'markdown-editor': '^1.0.0' },
    capabilities: ['metadata.tags'],

    id: 'tags',
    name: '标签',
    description: '以嵌套树展示 Vault 中的所有标签及引用文件数。',
  }

  onload(): void {
    this.registerEditorExtension(
      'inline-tags',
      createInlineTagExtension,
      { order: 100, scope: 'both' },
    )
    this.registerView('tags', (leaf) => new TagsView(leaf), Tags)

    const workspace = this.app.workspace
    if (!workspace.listLeaves().some((leaf) => leaf.view.type === 'tags')) {
      workspace.createLeaf(
        { type: 'tags', title: '标签', state: null },
        { region: 'right' },
      )
    }
  }
}

export function buildTagTree(
  files: ReadonlyArray<Pick<CachedMetadata, 'path' | 'tags'>>,
): TagTreeNode[] {
  const roots = new Map<string, MutableTagNode>()
  for (const file of files) {
    for (const rawTag of new Set(file.tags)) {
      const parts = rawTag.split('/').map((part) => part.trim()).filter(Boolean)
      if (parts.length === 0) continue
      let children = roots
      let tag = ''
      let leaf: MutableTagNode | null = null
      for (const part of parts) {
        tag = tag ? `${tag}/${part}` : part
        let node = children.get(part)
        if (!node) {
          node = {
            name: part,
            tag,
            directFiles: new Set(),
            files: new Set(),
            children: new Map(),
          }
          children.set(part, node)
        }
        node.files.add(file.path)
        leaf = node
        children = node.children
      }
      leaf?.directFiles.add(file.path)
    }
  }
  return [...roots.values()]
    .sort(compareMutableTags)
    .map(freezeTagNode)
}

function freezeTagNode(node: MutableTagNode): TagTreeNode {
  return {
    name: node.name,
    tag: node.tag,
    directCount: node.directFiles.size,
    count: node.files.size,
    children: [...node.children.values()]
      .sort(compareMutableTags)
      .map(freezeTagNode),
  }
}

function compareMutableTags(a: MutableTagNode, b: MutableTagNode): number {
  return a.name.localeCompare(b.name)
}

function renderTagNode(
  node: TagTreeNode,
  depth: number,
  openTag: (tag: string) => void,
): HTMLElement {
  const container = document.createElement(
    node.children.length ? 'details' : 'div',
  )
  container.className = 'tags-view__node'
  if (node.children.length) (container as HTMLDetailsElement).open = depth === 0

  const row = document.createElement(node.children.length ? 'summary' : 'div')
  row.className = 'tags-view__row'
  row.style.paddingInlineStart = `${8 + depth * 14}px`
  row.title = `#${node.tag} · ${node.count} 个文件`
  const name = document.createElement('span')
  name.className = 'tags-view__name'
  name.textContent = `#${node.name}`
  name.title = `搜索 #${node.tag}`
  name.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    openTag(node.tag)
  })
  const count = document.createElement('span')
  count.className = 'tags-view__count'
  count.textContent = node.directCount === node.count
    ? String(node.count)
    : `${node.directCount}/${node.count}`
  count.title = '直接引用 / 包含子标签的文件数'
  row.append(name, count)
  container.appendChild(row)

  for (const child of node.children)
    container.appendChild(renderTagNode(child, depth + 1, openTag))
  return container
}
