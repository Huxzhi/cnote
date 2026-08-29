import type { EditorView } from '@codemirror/view'
import type { LinkResolution } from '../../../metadata/metadataCache.ts'
import type {
  WikiLinkContext,
  WikiLinkInfo,
} from '../../../metadata/types.ts'
import { basename } from '../../../vault/adapters/VaultAdapter.ts'
import {
  collectExplicitFileTags,
  type TaggableFile,
} from '../tags/tagFiles.ts'
import { createMarkdownContextPreview } from './cm6/markdownContextPreview.ts'

type BacklinkReference = Pick<WikiLinkInfo, 'context'>

export interface MarkdownRelatedOptions {
  showBacklinksAtBottom: boolean
  showSameTagFilesAtBottom: boolean
}

export interface RelatedLink {
  path: string
  count: number
  contexts?: readonly WikiLinkContext[]
}

export interface RelatedLinkGroup {
  title: '正向链接' | '反向链接'
  links: RelatedLink[]
}

export interface TagThumbnailFile {
  path: string
  thumbnail: string | null
}

export interface SameTagColumn {
  tag: string
  files: TagThumbnailFile[]
}

export interface RelatedPagesContext {
  getPath(): string | null
  getOptions(): MarkdownRelatedOptions
  getForwardLinks(path: string): ReadonlyMap<string, number>
  getBacklinks(path: string): ReadonlyMap<string, readonly BacklinkReference[]>
  getMarkdownFiles(): readonly TaggableFile[]
  isBacklinkCollapsed(path: string): boolean
  setBacklinkCollapsed(path: string, collapsed: boolean): void
  resolveLink(target: string): LinkResolution
  openFile(path: string): void | Promise<void>
}

export function readMarkdownRelatedOptions(
  state: unknown,
  defaults: MarkdownRelatedOptions,
): MarkdownRelatedOptions {
  const value = isRecord(state) ? state : {}
  return {
    showBacklinksAtBottom:
      typeof value.showBacklinksAtBottom === 'boolean'
        ? value.showBacklinksAtBottom
        : defaults.showBacklinksAtBottom,
    showSameTagFilesAtBottom:
      typeof value.showSameTagFilesAtBottom === 'boolean'
        ? value.showSameTagFilesAtBottom
        : defaults.showSameTagFilesAtBottom,
  }
}

export function withMarkdownRelatedOption(
  state: unknown,
  key: keyof MarkdownRelatedOptions,
  value: boolean,
): Record<string, unknown> {
  return { ...(isRecord(state) ? state : {}), [key]: value }
}

export function collectForwardLinkPages(
  targets: ReadonlyMap<string, number>,
): RelatedLink[] {
  return [...targets.entries()]
    .map(([path, count]) => ({ path, count }))
    .sort((left, right) => left.path.localeCompare(right.path))
}

export function collectBacklinkPages(
  sources: ReadonlyMap<string, readonly BacklinkReference[]>,
): RelatedLink[] {
  return [...sources.entries()]
    .map(([path, links]) => ({
      path,
      count: links.length,
      contexts: links.map((link) => link.context),
    }))
    .sort((left, right) => left.path.localeCompare(right.path))
}

export function collectRelatedLinkGroups(
  forwardLinks: readonly RelatedLink[],
  backlinks: readonly RelatedLink[],
): RelatedLinkGroup[] {
  return [
    { title: '正向链接' as const, links: [...forwardLinks] },
    { title: '反向链接' as const, links: [...backlinks] },
  ].filter((group) => group.links.length > 0)
}

export function collectSameTagColumns(
  files: readonly TaggableFile[],
  currentPath: string,
): SameTagColumn[] {
  const current = files.find((file) => file.path === currentPath)
  if (!current) return []
  // The footer follows Dataview's file.etags semantics: nested tags are kept
  // intact and parent tags introduced by flattening are never rendered.
  const currentTags = collectExplicitFileTags(current)
  return currentTags
    .map((tag) => ({
      tag,
      files: files
        .filter(
          (file) =>
            file.path !== currentPath &&
            collectExplicitFileTags(file).some(
              (candidate) => normalizeTagKey(candidate) === normalizeTagKey(tag),
            ),
        )
        .map((file) => ({
          path: file.path,
          thumbnail: thumbnailFromFrontmatter(file.frontmatter),
        }))
        .sort((left, right) => left.path.localeCompare(right.path)),
    }))
    .filter((column) => column.files.length > 0)
    .sort((left, right) => left.tag.localeCompare(right.tag))
}

/** Render the metadata-driven footer owned by a Markdown leaf. */
export function renderRelatedPages(
  container: HTMLElement,
  context: RelatedPagesContext,
): () => void {
  container.replaceChildren()
  const options = context.getOptions()
  const path = context.getPath()
  const visible =
    path !== null &&
    (options.showBacklinksAtBottom || options.showSameTagFilesAtBottom)
  container.hidden = !visible
  if (!visible || path === null) return () => {}

  const renderer = new RelatedPagesRenderer(
    container.ownerDocument,
    context.openFile,
    context.resolveLink,
    context.isBacklinkCollapsed,
    context.setBacklinkCollapsed,
  )
  const sections: HTMLElement[] = []
  if (options.showBacklinksAtBottom) {
    const links = renderer.renderLinks(
      collectForwardLinkPages(context.getForwardLinks(path)),
      collectBacklinkPages(context.getBacklinks(path)),
    )
    if (links) sections.push(links)
  }
  if (options.showSameTagFilesAtBottom) {
    const sameTags = renderer.renderTagColumns(
      collectSameTagColumns(context.getMarkdownFiles(), path),
    )
    if (sameTags) sections.push(sameTags)
  }
  container.append(...sections)
  container.hidden = sections.length === 0
  return () => renderer.destroy()
}

class RelatedPagesRenderer {
  private readonly document: Document
  private readonly openFile: (path: string) => void | Promise<void>
  private readonly resolveLink: RelatedPagesContext['resolveLink']
  private readonly isBacklinkCollapsed: RelatedPagesContext['isBacklinkCollapsed']
  private readonly setBacklinkCollapsed: RelatedPagesContext['setBacklinkCollapsed']
  private readonly contextViews: EditorView[] = []

  constructor(
    document: Document,
    openFile: (path: string) => void | Promise<void>,
    resolveLink: RelatedPagesContext['resolveLink'],
    isBacklinkCollapsed: RelatedPagesContext['isBacklinkCollapsed'],
    setBacklinkCollapsed: RelatedPagesContext['setBacklinkCollapsed'],
  ) {
    this.document = document
    this.openFile = openFile
    this.resolveLink = resolveLink
    this.isBacklinkCollapsed = isBacklinkCollapsed
    this.setBacklinkCollapsed = setBacklinkCollapsed
  }

  renderLinks(
    forwardLinks: readonly RelatedLink[],
    backlinks: readonly RelatedLink[],
  ): HTMLElement | null {
    const groups = collectRelatedLinkGroups(forwardLinks, backlinks)
    if (groups.length === 0) return null
    const section = this.document.createElement('section')
    section.className = 'markdown-related-pages__links'
    for (const group of groups)
      section.appendChild(this.renderLinkGroup(group.title, group.links))
    return section
  }

  renderTagColumns(columns: readonly SameTagColumn[]): HTMLElement | null {
    if (columns.length === 0) return null
    const section = this.document.createElement('section')
    section.className = 'markdown-related-pages__tags-section'
    const columnsEl = this.document.createElement('div')
    columnsEl.className = 'markdown-related-pages__tag-columns'
    for (const column of columns)
      columnsEl.appendChild(this.renderTagColumn(column))
    section.appendChild(columnsEl)
    return section
  }

  private renderLinkGroup(
    title: string,
    links: readonly RelatedLink[],
  ): HTMLElement {
    const group = this.document.createElement('div')
    group.className = 'markdown-related-pages__link-group'
    if (links.some((link) => link.contexts))
      group.classList.add('markdown-related-pages__link-group--contextual')
    group.appendChild(this.renderHeading(title, links.length))
    const list = this.document.createElement('div')
    list.className = 'markdown-related-pages__link-list'
    for (const link of links) {
      list.appendChild(this.renderRelatedLink(link))
    }
    group.appendChild(list)
    return group
  }

  private renderRelatedLink(link: RelatedLink): HTMLElement {
    if (!link.contexts) return this.renderLinkButton(link)

    const entry = this.document.createElement('details')
    entry.className = 'markdown-related-pages__backlink'
    entry.open = !this.isBacklinkCollapsed(link.path)
    const summary = this.document.createElement('summary')
    summary.className = 'markdown-related-pages__backlink-summary'
    summary.title = link.path
    const name = this.document.createElement('span')
    name.className = 'markdown-related-pages__backlink-name'
    name.textContent = basename(link.path).replace(/\.md$/i, '')
    summary.appendChild(name)
    if (link.count > 1) {
      const count = this.document.createElement('span')
      count.className = 'markdown-related-pages__backlink-count'
      count.textContent = String(link.count)
      summary.appendChild(count)
    }
    entry.appendChild(summary)
    const contexts = this.document.createElement('div')
    contexts.className = 'markdown-related-pages__backlink-contexts'
    for (const context of link.contexts)
      contexts.appendChild(this.renderBacklinkContext(link.path, context))
    entry.appendChild(contexts)
    entry.addEventListener('toggle', () =>
      this.setBacklinkCollapsed(link.path, !entry.open))
    return entry
  }

  private renderLinkButton(link: RelatedLink): HTMLButtonElement {
    const button = this.document.createElement('button')
    button.type = 'button'
    button.className = 'markdown-related-pages__link'
    button.title = link.path
    button.textContent = basename(link.path).replace(/\.md$/i, '')
    if (link.count > 1) {
      const count = this.document.createElement('span')
      count.textContent = String(link.count)
      button.appendChild(count)
    }
    button.addEventListener('click', () => void this.openFile(link.path))
    return button
  }

  private renderBacklinkContext(
    path: string,
    context: WikiLinkContext,
  ): HTMLElement {
    const host = this.document.createElement('div')
    host.className = 'markdown-related-pages__backlink-context'
    host.title = path
    const view = createMarkdownContextPreview(host, {
      context: { before: null, line: context.line, after: null },
      resolveLink: this.resolveLink,
      openLink: this.openFile,
      openSource: () => this.openFile(path),
    })
    this.contextViews.push(view)
    return host
  }

  destroy(): void {
    for (const view of this.contextViews.splice(0)) view.destroy()
  }

  private renderTagColumn(column: SameTagColumn): HTMLElement {
    const group = this.document.createElement('div')
    group.className = 'markdown-related-pages__tag-column'
    group.appendChild(this.renderHeading(`#${column.tag}`, column.files.length))
    const cards = this.document.createElement('div')
    cards.className = 'markdown-related-pages__thumbnails'
    for (const file of column.files) cards.appendChild(this.renderThumbnail(file))
    group.appendChild(cards)
    return group
  }

  private renderThumbnail(file: TagThumbnailFile): HTMLElement {
    const button = this.document.createElement('button')
    button.type = 'button'
    button.className = 'markdown-related-pages__thumbnail'
    button.title = file.path
    const preview = this.document.createElement('span')
    preview.className = 'markdown-related-pages__thumbnail-preview'
    const name = basename(file.path).replace(/\.md$/i, '')
    if (file.thumbnail) {
      const image = this.document.createElement('img')
      image.src = file.thumbnail
      image.alt = ''
      image.loading = 'lazy'
      preview.appendChild(image)
    } else {
      preview.classList.add('markdown-related-pages__thumbnail-preview--text')
      preview.textContent = name.slice(0, 1).toLocaleUpperCase()
    }
    const title = this.document.createElement('span')
    title.className = 'markdown-related-pages__thumbnail-title'
    title.textContent = name
    button.append(preview, title)
    button.addEventListener('click', () => void this.openFile(file.path))
    return button
  }

  private renderHeading(title: string, count: number): HTMLElement {
    const heading = this.document.createElement('h3')
    heading.className = 'markdown-related-pages__heading'
    heading.textContent = title
    const countEl = this.document.createElement('span')
    countEl.className = 'markdown-related-pages__count'
    countEl.textContent = String(count)
    heading.appendChild(countEl)
    return heading
  }

}

function thumbnailFromFrontmatter(
  frontmatter: Record<string, unknown> | undefined,
): string | null {
  if (!frontmatter) return null
  for (const key of ['cover', 'image', 'thumbnail', 'banner']) {
    const value = frontmatter[key]
    if (typeof value !== 'string') continue
    const source = value.trim().replace(/^!\[\[|\]\]$/g, '')
    if (/^(?:https?:|data:|blob:)/i.test(source)) return source
  }
  return null
}

function normalizeTagKey(value: string): string {
  return value.trim().replace(/^#+/, '').toLocaleLowerCase()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
