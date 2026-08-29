import { syntaxTree } from '@codemirror/language'
import {
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from '@codemirror/view'
import type { LinkResolution } from '../../../../metadata/metadataCache.ts'
import type { Vault } from '../../../../vault/vault.ts'
import type { FileView } from '../../../../components/FileView.ts'

export const IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.ico',
  '.bmp',
  '.avif',
])

export interface MarkdownEmbedExtensionContext {
  sourcePath: string
  embedStack: readonly string[]
}

export interface EmbedPreviewContext {
  getVault(): Vault | null
  getFileViewType?(path: string): string | null
  createFileView?(
    path: string,
    requestLayout: () => void,
  ): FileView | null
  resolveLink(target: string): LinkResolution
  getSourcePath?(): string | undefined
  getRevision?(path: string): string | number | undefined
  openLink?(path: string): void | Promise<void>
  createMarkdownExtensions?(context: MarkdownEmbedExtensionContext): Extension
  embedStack?: readonly string[]
  maxDepth?: number
}

export const refreshEmbedPreviews = StateEffect.define<void>()

interface ImageEmbed {
  kind: 'image'
  path: string
  alt: string
  revision?: string | number
}

interface MarkdownEmbed {
  kind: 'markdown'
  path: string
  anchor?: string
  label: string
  revision?: string | number
  embedStack: readonly string[]
}

interface FileViewEmbed {
  kind: 'view'
  path: string
  viewType: string
  label: string
  revision?: string | number
}

export type ResolvedEmbedTarget =
  | Omit<ImageEmbed, 'revision'>
  | Omit<MarkdownEmbed, 'revision' | 'embedStack'>
  | Omit<FileViewEmbed, 'revision'>

interface EmbedDom extends HTMLElement {
  embedState?: {
    alive: boolean
    objectUrl: string | null
    nestedView: EditorView | null
    fileView: FileView | null
  }
}

class ImageEmbedWidget extends WidgetType {
  private readonly getVault: () => Vault | null
  private readonly embed: ImageEmbed

  constructor(getVault: () => Vault | null, embed: ImageEmbed) {
    super()
    this.getVault = getVault
    this.embed = embed
  }

  eq(other: ImageEmbedWidget): boolean {
    return (
      other.embed.path === this.embed.path &&
      other.embed.alt === this.embed.alt &&
      other.embed.revision === this.embed.revision
    )
  }

  toDOM(): HTMLElement {
    const el = document.createElement('div') as EmbedDom
    el.className = 'cm-embed'
    const img = document.createElement('img')
    img.className = 'cm-embed__image'
    img.alt = this.embed.alt
    el.appendChild(img)

    const state = {
      alive: true,
      objectUrl: null as string | null,
      nestedView: null as EditorView | null,
      fileView: null as FileView | null,
    }
    el.embedState = state
    const vault = this.getVault()
    if (!vault) {
      el.dataset.message = '尚未打开文件库'
      return el
    }

    void vault
      .readBinary(this.embed.path)
      .then((bytes) => {
        if (!state.alive) return
        state.objectUrl = URL.createObjectURL(
          new Blob([toArrayBuffer(bytes)], {
            type: mimeTypeForPath(this.embed.path),
          }),
        )
        img.src = state.objectUrl
      })
      .catch(() => {
        if (state.alive) el.dataset.message = `无法加载图片：${this.embed.path}`
      })

    return el
  }

  destroy(dom: HTMLElement): void {
    destroyEmbedDom(dom)
  }
}

class MarkdownEmbedWidget extends WidgetType {
  private readonly ctx: EmbedPreviewContext
  private readonly embed: MarkdownEmbed

  constructor(ctx: EmbedPreviewContext, embed: MarkdownEmbed) {
    super()
    this.ctx = ctx
    this.embed = embed
  }

  eq(other: MarkdownEmbedWidget): boolean {
    return (
      other.embed.path === this.embed.path &&
      other.embed.anchor === this.embed.anchor &&
      other.embed.label === this.embed.label &&
      other.embed.revision === this.embed.revision &&
      samePaths(other.embed.embedStack, this.embed.embedStack)
    )
  }

  toDOM(parentView: EditorView): HTMLElement {
    const el = document.createElement('section') as EmbedDom
    el.className = 'cm-embed cm-embed--markdown'

    const header = document.createElement('button')
    header.type = 'button'
    header.className = 'cm-embed__header'
    header.textContent = this.embed.label
    header.title = `打开 ${this.embed.path}`
    header.disabled = !this.ctx.openLink
    header.addEventListener('mousedown', (event) => {
      event.preventDefault()
    })
    header.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      void this.ctx.openLink?.(this.embed.path)
    })
    el.appendChild(header)

    const body = document.createElement('div')
    body.className = 'cm-embed__markdown'
    body.dataset.message = '正在加载…'
    el.appendChild(body)

    const state = {
      alive: true,
      objectUrl: null as string | null,
      nestedView: null as EditorView | null,
      fileView: null as FileView | null,
    }
    el.embedState = state

    const vault = this.ctx.getVault()
    const createExtensions = this.ctx.createMarkdownExtensions
    if (!vault || !createExtensions) {
      body.dataset.message = '无法创建 Markdown 预览'
      return el
    }

    void vault
      .read(this.embed.path)
      .then((source) => {
        if (!state.alive) return
        const extracted = extractMarkdownEmbedContent(source, this.embed.anchor)
        if (!extracted.found) {
          body.dataset.message = this.embed.anchor
            ? `找不到引用位置：#${this.embed.anchor}`
            : '嵌入内容为空'
          parentView.requestMeasure()
          return
        }
        if (!extracted.content) {
          body.dataset.message = '嵌入内容为空'
          parentView.requestMeasure()
          return
        }

        delete body.dataset.message
        state.nestedView = new EditorView({
          doc: extracted.content,
          extensions: createExtensions({
            sourcePath: this.embed.path,
            embedStack: this.embed.embedStack,
          }),
          parent: body,
        })
        parentView.requestMeasure()
      })
      .catch(() => {
        if (!state.alive) return
        body.dataset.message = `无法加载笔记：${this.embed.path}`
        parentView.requestMeasure()
      })

    return el
  }

  destroy(dom: HTMLElement): void {
    destroyEmbedDom(dom)
  }
}

class FileViewEmbedWidget extends WidgetType {
  private readonly ctx: EmbedPreviewContext
  private readonly embed: FileViewEmbed

  constructor(ctx: EmbedPreviewContext, embed: FileViewEmbed) {
    super()
    this.ctx = ctx
    this.embed = embed
  }

  eq(other: FileViewEmbedWidget): boolean {
    return other.embed.path === this.embed.path &&
      other.embed.viewType === this.embed.viewType &&
      other.embed.label === this.embed.label &&
      other.embed.revision === this.embed.revision
  }

  toDOM(parentView: EditorView): HTMLElement {
    const el = document.createElement('section') as EmbedDom
    el.className = 'cm-embed cm-embed--view'
    el.dataset.viewType = this.embed.viewType

    const header = document.createElement('button')
    header.type = 'button'
    header.className = 'cm-embed__header'
    header.textContent = this.embed.label
    header.title = `打开 ${this.embed.path}`
    header.disabled = !this.ctx.openLink
    header.addEventListener('mousedown', (event) => event.preventDefault())
    header.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      void this.ctx.openLink?.(this.embed.path)
    })

    const body = document.createElement('div')
    body.className = 'cm-embed__view'
    el.append(header, body)
    const state = {
      alive: true,
      objectUrl: null as string | null,
      nestedView: null as EditorView | null,
      fileView: null as FileView | null,
    }
    el.embedState = state

    try {
      const fileView = this.ctx.createFileView?.(
        this.embed.path,
        () => parentView.requestMeasure(),
      ) ?? null
      if (!fileView) {
        body.dataset.message = `无法创建 ${this.embed.viewType} 预览`
        return el
      }
      state.fileView = fileView
      el.classList.toggle(
        'cm-embed--view-image',
        fileView.presentation === 'image',
      )
      body.appendChild(fileView.containerEl)
      parentView.requestMeasure()
    } catch (error) {
      console.error(`Embedded view failed: ${this.embed.path}`, error)
      body.dataset.message = `无法加载嵌入文件：${this.embed.path}`
    }
    return el
  }

  destroy(dom: HTMLElement): void {
    destroyEmbedDom(dom)
  }
}

class EmbedMessageWidget extends WidgetType {
  private readonly message: string

  constructor(message: string) {
    super()
    this.message = message
  }

  eq(other: EmbedMessageWidget): boolean {
    return other.message === this.message
  }

  toDOM(): HTMLElement {
    const el = document.createElement('div')
    el.className = 'cm-embed cm-embed--message'
    el.textContent = this.message
    return el
  }
}

export function createEmbedPreviewPlugin(ctx: EmbedPreviewContext) {
  return StateField.define<DecorationSet>({
    create: (state) => buildEmbedDecorations(state, ctx),
    update: (decorations, tr) => {
      const selectionMoved =
        tr.state.selection.main.head !== tr.startState.selection.main.head
      const metadataChanged = tr.effects.some((effect) =>
        effect.is(refreshEmbedPreviews),
      )
      if (tr.docChanged || selectionMoved || metadataChanged) {
        return buildEmbedDecorations(tr.state, ctx)
      }
      return decorations.map(tr.changes)
    },
    provide: (field) => EditorView.decorations.from(field),
  })
}

// Kept for callers that only need the extension shape. The editor uses the
// factory above so embeds resolve through the active metadata cache.
export const embedPreviewPlugin = createEmbedPreviewPlugin({
  getVault: () => null,
  resolveLink: () => ({ kind: 'missing' }),
})

export function clearEmbedUrlCache(): void {}

function buildEmbedDecorations(
  state: EditorView['state'],
  ctx: EmbedPreviewContext,
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const selection = state.selection.main

  syntaxTree(state).iterate({
    from: 0,
    to: state.doc.length,
    enter(node) {
      if (node.name !== 'WikiEmbed') return
      if (selection.from < node.to && selection.to > node.from) return false

      const line = state.doc.lineAt(node.from)
      const before = state.sliceDoc(line.from, node.from)
      const after = state.sliceDoc(node.to, line.to)
      if (before.trim() !== '' || after.trim() !== '') return false

      const cursor = node.node.cursor()
      let rawTarget = ''
      if (cursor.firstChild()) {
        do {
          if (cursor.name === 'WikiEmbedTarget') {
            rawTarget = state.sliceDoc(cursor.from, cursor.to)
            break
          }
        } while (cursor.nextSibling())
      }

      const resolved = resolveEmbedTarget(
        rawTarget,
        ctx.resolveLink,
        ctx.getSourcePath?.(),
        ctx.getFileViewType,
      )
      if (!resolved) return false

      let widget: WidgetType
      if (resolved.kind === 'image') {
        widget = new ImageEmbedWidget(ctx.getVault, {
          ...resolved,
          revision: ctx.getRevision?.(resolved.path),
        })
      } else if (resolved.kind === 'view') {
        widget = new FileViewEmbedWidget(ctx, {
          ...resolved,
          revision: ctx.getRevision?.(resolved.path),
        })
      } else {
        const sourcePath = ctx.getSourcePath?.()
        const ancestors = ctx.embedStack?.length
          ? [...ctx.embedStack]
          : sourcePath
            ? [sourcePath]
            : []
        const isTopLevelSelfAnchor =
          Boolean(resolved.anchor) &&
          Boolean(sourcePath) &&
          normalizePath(sourcePath ?? '') === normalizePath(resolved.path) &&
          !ctx.embedStack?.length
        if (!isTopLevelSelfAnchor && includesPath(ancestors, resolved.path)) {
          widget = new EmbedMessageWidget(`已阻止循环嵌入：${resolved.path}`)
        } else if (ancestors.length >= (ctx.maxDepth ?? 4)) {
          widget = new EmbedMessageWidget(
            `嵌入层级已达到上限：${resolved.path}`,
          )
        } else {
          widget = new MarkdownEmbedWidget(ctx, {
            ...resolved,
            revision: ctx.getRevision?.(resolved.path),
            embedStack: isTopLevelSelfAnchor
              ? ancestors
              : [...ancestors, resolved.path],
          })
        }
      }

      builder.add(
        line.from,
        Math.min(line.to + 1, state.doc.length),
        Decoration.replace({ block: true, widget }),
      )
      return false
    },
  })
  return builder.finish()
}

export function resolveEmbedTarget(
  rawTarget: string,
  resolveLink: (target: string) => LinkResolution,
  sourcePath?: string,
  getFileViewType?: (path: string) => string | null,
): ResolvedEmbedTarget | null {
  const pipe = rawTarget.indexOf('|')
  const target = (pipe === -1 ? rawTarget : rawTarget.slice(0, pipe)).trim()
  const alias = (pipe === -1 ? '' : rawTarget.slice(pipe + 1)).trim()
  if (!target) return null

  const hash = target.indexOf('#')
  const fileTarget = (hash === -1 ? target : target.slice(0, hash)).trim()
  const anchor =
    hash === -1 ? undefined : target.slice(hash + 1).trim() || undefined

  let path: string
  if (!fileTarget && sourcePath) {
    path = sourcePath
  } else {
    if (!fileTarget) return null
    const targetWithExtension = hasFileExtension(fileTarget)
      ? fileTarget
      : `${fileTarget}.md`
    const result = resolveLink(targetWithExtension)
    if (result.kind !== 'resolved') return null
    path = result.path
  }

  const viewType = getFileViewType?.(path) ?? null
  if (viewType && (!anchor || viewType !== 'markdown')) {
    return {
      kind: 'view',
      path,
      viewType,
      label: alias || basenameWithoutExtension(path),
    }
  }
  if (isImagePath(path)) {
    return {
      kind: 'image',
      path,
      alt: alias || path,
    }
  }
  if (!isMarkdownPath(path) && viewType !== 'markdown') return null

  const stem = basenameWithoutExtension(path)
  return {
    kind: 'markdown',
    path,
    anchor,
    label: alias || (anchor ? `${stem} › ${anchor}` : stem),
  }
}

export interface ExtractedMarkdownEmbed {
  content: string
  found: boolean
}

export function extractMarkdownEmbedContent(
  source: string,
  anchor?: string,
): ExtractedMarkdownEmbed {
  const lines = stripFrontmatter(source.replace(/^\uFEFF/, '').split(/\r?\n/))
  if (!anchor) {
    return {
      content: trimBlankLines(lines).join('\n'),
      found: true,
    }
  }

  if (anchor.startsWith('^')) {
    return extractBlock(lines, anchor.slice(1))
  }
  return extractHeading(lines, anchor)
}

function extractHeading(
  lines: string[],
  anchor: string,
): ExtractedMarkdownEmbed {
  const headings = collectHeadings(lines)
  const wanted = normalizeAnchor(anchor)
  const heading = headings.find(
    (entry) => normalizeAnchor(entry.text) === wanted,
  )
  if (!heading) return { content: '', found: false }

  const next = headings.find(
    (entry) => entry.line > heading.line && entry.level <= heading.level,
  )
  const content = trimBlankLines(
    lines.slice(heading.line, next?.line ?? lines.length),
  ).join('\n')
  return { content, found: true }
}

function extractBlock(
  lines: string[],
  blockId: string,
): ExtractedMarkdownEmbed {
  if (!blockId) return { content: '', found: false }
  const marker = new RegExp(`(?:^|\\s)\\^${escapeRegExp(blockId)}\\s*$`)
  const lineIndex = lines.findIndex((line) => marker.test(line))
  if (lineIndex < 0) return { content: '', found: false }

  let from = lineIndex
  let to = lineIndex + 1
  while (from > 0 && lines[from - 1].trim() !== '') from--
  while (to < lines.length && lines[to].trim() !== '') to++

  const content = lines.slice(from, to)
  content[lineIndex - from] = content[lineIndex - from]
    .replace(marker, '')
    .trimEnd()
  return {
    content: trimBlankLines(content).join('\n'),
    found: true,
  }
}

interface HeadingLocation {
  line: number
  level: number
  text: string
}

function collectHeadings(lines: string[]): HeadingLocation[] {
  const headings: HeadingLocation[] = []
  for (let index = 0; index < lines.length; index++) {
    const atx = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(lines[index])
    if (atx) {
      headings.push({
        line: index,
        level: atx[1].length,
        text: atx[2],
      })
      continue
    }
    if (
      index + 1 < lines.length &&
      lines[index].trim() !== '' &&
      /^[ \t]*(=+|-+)[ \t]*$/.test(lines[index + 1])
    ) {
      headings.push({
        line: index,
        level: lines[index + 1].trim().startsWith('=') ? 1 : 2,
        text: lines[index].trim(),
      })
      index++
    }
  }
  return headings
}

function stripFrontmatter(lines: string[]): string[] {
  if (lines[0]?.trim() !== '---') return lines
  const close = lines.findIndex(
    (line, index) =>
      index > 0 && (line.trim() === '---' || line.trim() === '...'),
  )
  return close < 0 ? lines : lines.slice(close + 1)
}

function trimBlankLines(lines: string[]): string[] {
  let from = 0
  let to = lines.length
  while (from < to && lines[from].trim() === '') from++
  while (to > from && lines[to - 1].trim() === '') to--
  return lines.slice(from, to)
}

function normalizeAnchor(value: string): string {
  let decoded = value
  try {
    decoded = decodeURIComponent(value)
  } catch {
    // Keep malformed percent escapes literal.
  }
  return decoded.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

function isImagePath(path: string): boolean {
  const dot = path.lastIndexOf('.')
  return dot >= 0 && IMAGE_EXTS.has(path.slice(dot).toLowerCase())
}

function isMarkdownPath(path: string): boolean {
  return path.toLocaleLowerCase().endsWith('.md')
}

function hasFileExtension(path: string): boolean {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  return name.lastIndexOf('.') > 0
}

function basenameWithoutExtension(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return name.replace(/\.md$/i, '')
}

function includesPath(paths: readonly string[], target: string): boolean {
  const normalized = normalizePath(target)
  return paths.some((path) => normalizePath(path) === normalized)
}

function samePaths(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    left.every(
      (path, index) => normalizePath(path) === normalizePath(right[index]),
    )
  )
}

function normalizePath(path: string): string {
  return path.replaceAll('\\', '/').toLocaleLowerCase()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function destroyEmbedDom(dom: HTMLElement): void {
  const state = (dom as EmbedDom).embedState
  if (!state) return
  state.alive = false
  state.nestedView?.destroy()
  state.nestedView = null
  state.fileView?.destroy()
  state.fileView = null
  if (state.objectUrl) URL.revokeObjectURL(state.objectUrl)
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  return buffer
}

function mimeTypeForPath(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg'
    case 'png':
      return 'image/png'
    case 'gif':
      return 'image/gif'
    case 'webp':
      return 'image/webp'
    case 'svg':
      return 'image/svg+xml'
    case 'bmp':
      return 'image/bmp'
    case 'ico':
      return 'image/x-icon'
    case 'avif':
      return 'image/avif'
    default:
      return 'application/octet-stream'
  }
}

export const embedTheme = EditorView.baseTheme({
  '.cm-embed': {
    display: 'block',
    maxWidth: '100%',
    padding: '0.25rem 0',
  },
  '.cm-embed__image': {
    display: 'block',
    maxWidth: '100%',
    maxHeight: '70vh',
    borderRadius: '4px',
  },
  '.cm-embed[data-message]::after, .cm-embed__markdown[data-message]::after': {
    content: 'attr(data-message)',
    display: 'block',
    padding: '12px 16px',
    color: 'var(--text-muted, var(--color-text-muted))',
  },
  '.cm-embed__view[data-message]::after': {
    content: 'attr(data-message)',
    display: 'block',
    padding: '12px 16px',
    color: 'var(--text-muted, var(--color-text-muted))',
  },
  '.cm-embed__view > [data-message]::after': {
    content: 'attr(data-message)',
    display: 'block',
    padding: '12px 16px',
    color: 'var(--text-muted, var(--color-text-muted))',
  },
  '.cm-embed--markdown': {
    overflow: 'hidden',
    border: '1px solid var(--color-border)',
    borderRadius: '8px',
    background: 'var(--color-surface)',
  },
  '.cm-embed__header': {
    width: '100%',
    minHeight: '34px',
    padding: '6px 12px',
    overflow: 'hidden',
    border: '0',
    borderBottom: '1px solid var(--color-border-subtle)',
    background: 'var(--color-surface-raised)',
    color: 'var(--color-accent)',
    cursor: 'pointer',
    font: '600 12px/1.4 system-ui, sans-serif',
    textAlign: 'left',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  '.cm-embed__header:disabled': {
    color: 'var(--color-text-muted)',
    cursor: 'default',
  },
  '.cm-embed__markdown': {
    maxHeight: '70vh',
    overflow: 'auto',
  },
  '.cm-embed--view': {
    overflow: 'hidden',
    border: '1px solid var(--color-border)',
    borderRadius: '8px',
    background: 'var(--color-surface)',
  },
  '.cm-embed__view': {
    height: 'min(70vh, 560px)',
    minHeight: '240px',
    overflow: 'hidden',
  },
  '.cm-embed__view > .workspace-view': {
    height: '100%',
  },
  '.cm-embed__view .file-view-navigation': {
    display: 'none',
  },
  '.cm-embed__view .canvas-toolbar': {
    display: 'none',
  },
  '.cm-embed--view-image .cm-embed__view': {
    height: 'auto',
    minHeight: '0',
    overflow: 'auto',
  },
  '.cm-embed--view-image .cm-embed__view > *': {
    display: 'grid',
    placeItems: 'center',
    minHeight: '120px',
    padding: '12px',
    boxSizing: 'border-box',
  },
  '.cm-embed--view-image .cm-embed__view svg, .cm-embed--view-image .cm-embed__view img': {
    display: 'block',
    maxWidth: '100%',
    maxHeight: '70vh',
    width: 'auto',
    height: 'auto',
  },
  '.cm-embed__markdown > .cm-editor': {
    height: 'auto',
    background: 'transparent',
  },
  '.cm-embed__markdown .cm-scroller': {
    overflow: 'visible',
  },
  '.cm-embed__markdown .cm-content': {
    maxWidth: 'none',
    minHeight: '0',
    margin: '0',
    padding: '12px 16px',
    fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
    fontSize: '13px',
  },
  '.cm-embed__markdown .cm-cursor, .cm-embed__markdown .cm-selectionLayer': {
    display: 'none',
  },
  '.cm-embed__markdown .cm-task-checkbox:disabled': {
    cursor: 'default',
    opacity: '1',
  },
  '.cm-embed--message': {
    padding: '10px 12px',
    borderLeft: '3px solid var(--color-danger)',
    background: 'var(--color-surface-raised)',
    color: 'var(--color-text-muted)',
  },
})
