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

export interface SameTagGroup {
  tag: string
  links: RelatedLink[]
}

export interface RelatedPagesContext {
  getPath(): string | null
  getOptions(): MarkdownRelatedOptions
  getForwardLinks(path: string): ReadonlyMap<string, number>
  getBacklinks(path: string): ReadonlyMap<string, readonly BacklinkReference[]>
  getMarkdownFiles(): readonly TaggableFile[]
  isBacklinkCollapsed(path: string): boolean
  setBacklinkCollapsed(path: string, collapsed: boolean): void
  resolveLink(target: string, sourcePath?: string): LinkResolution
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

export function collectSameTagGroups(
  files: readonly TaggableFile[],
  currentPath: string,
): SameTagGroup[] {
  const current = files.find((file) => file.path === currentPath)
  if (!current) return []
  // The footer follows Dataview's file.etags semantics: nested tags are kept
  // intact and parent tags introduced by flattening are never rendered.
  const currentTags = collectExplicitFileTags(current)
  return currentTags
    .map((tag) => ({
      tag,
      links: files
        .filter(
          (file) =>
            file.path !== currentPath &&
            collectExplicitFileTags(file).some(
              (candidate) => normalizeTagKey(candidate) === normalizeTagKey(tag),
            ),
        )
        .map((file) => {
          const contexts = (file.tagReferences ?? [])
            .filter((reference) =>
              normalizeTagKey(reference.tag) === normalizeTagKey(tag))
            .map((reference) => reference.context)
          return {
            path: file.path,
            count: Math.max(1, contexts.length),
            ...(contexts.length > 0 ? { contexts } : {}),
          }
        })
        .sort((left, right) => left.path.localeCompare(right.path)),
    }))
    .filter((group) => group.links.length > 0)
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
    const sameTags = renderer.renderTagGroups(
      collectSameTagGroups(context.getMarkdownFiles(), path),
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

  renderTagGroups(groups: readonly SameTagGroup[]): HTMLElement | null {
    if (groups.length === 0) return null
    const section = this.document.createElement('section')
    section.className = 'markdown-related-pages__tags-section'
    for (const group of groups) {
      const element = this.renderLinkGroup(
        `#${group.tag}`,
        group.links,
        `tag:${normalizeTagKey(group.tag)}:`,
      )
      element.classList.add('markdown-related-pages__tag-group')
      section.appendChild(element)
    }
    return section
  }

  private renderLinkGroup(
    title: string,
    links: readonly RelatedLink[],
    collapsePrefix = '',
  ): HTMLElement {
    const group = this.document.createElement('div')
    group.className = 'markdown-related-pages__link-group'
    if (links.some((link) => link.contexts))
      group.classList.add('markdown-related-pages__link-group--contextual')
    group.appendChild(this.renderHeading(title, links.length))
    const list = this.document.createElement('div')
    list.className = 'markdown-related-pages__link-list'
    for (const link of links) {
      list.appendChild(this.renderRelatedLink(
        link,
        `${collapsePrefix}${link.path}`,
      ))
    }
    group.appendChild(list)
    return group
  }

  private renderRelatedLink(
    link: RelatedLink,
    collapseKey: string,
  ): HTMLElement {
    if (!link.contexts) return this.renderLinkButton(link)

    const entry = this.document.createElement('details')
    entry.className = 'markdown-related-pages__backlink'
    entry.open = !this.isBacklinkCollapsed(collapseKey)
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
      this.setBacklinkCollapsed(collapseKey, !entry.open))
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
      resolveLink: target => this.resolveLink(target, path),
      openLink: this.openFile,
      openSource: () => this.openFile(path),
    })
    this.contextViews.push(view)
    return host
  }

  destroy(): void {
    for (const view of this.contextViews.splice(0)) view.destroy()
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

function normalizeTagKey(value: string): string {
  return value.trim().replace(/^#+/, '').toLocaleLowerCase()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
