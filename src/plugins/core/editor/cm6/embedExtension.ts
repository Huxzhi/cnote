import { syntaxTree } from '@codemirror/language'
import { RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from '@codemirror/view'
import type { LinkResolution } from '../../../../metadata/metadataCache.ts'
import type { Vault } from '../../../../vault/vault.ts'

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

export interface EmbedPreviewContext {
  getVault(): Vault | null
  resolveLink(target: string): LinkResolution
}

export const refreshEmbedPreviews = StateEffect.define<void>()

interface ImageEmbed {
  path: string
  alt: string
}

interface EmbedDom extends HTMLElement {
  embedState?: {
    alive: boolean
    objectUrl: string | null
  }
}

class ImageEmbedWidget extends WidgetType {
  private readonly getVault: () => Vault | null
  private readonly embed: ImageEmbed

  constructor(
    getVault: () => Vault | null,
    embed: ImageEmbed,
  ) {
    super()
    this.getVault = getVault
    this.embed = embed
  }

  eq(other: ImageEmbedWidget): boolean {
    return other.embed.path === this.embed.path && other.embed.alt === this.embed.alt
  }

  toDOM(): HTMLElement {
    const el = document.createElement('div') as EmbedDom
    el.className = 'cm-embed'
    const img = document.createElement('img')
    img.className = 'cm-embed__image'
    img.alt = this.embed.alt
    el.appendChild(img)

    const state = { alive: true, objectUrl: null as string | null }
    el.embedState = state
    const vault = this.getVault()
    if (!vault) {
      el.dataset.message = '尚未打开文件夹'
      return el
    }

    void vault.readBinary(this.embed.path)
      .then((bytes) => {
        if (!state.alive) return
        state.objectUrl = URL.createObjectURL(
          new Blob([toArrayBuffer(bytes)], { type: mimeTypeForPath(this.embed.path) }),
        )
        img.src = state.objectUrl
      })
      .catch(() => {
        if (state.alive) el.dataset.message = `无法加载图片: ${this.embed.path}`
      })

    return el
  }

  destroy(dom: HTMLElement): void {
    const state = (dom as EmbedDom).embedState
    if (!state) return
    state.alive = false
    if (state.objectUrl) URL.revokeObjectURL(state.objectUrl)
  }
}

export function createEmbedPreviewPlugin(ctx: EmbedPreviewContext) {
  return StateField.define<DecorationSet>({
    create: (state) => buildEmbedDecorations(state, ctx),
    update: (decorations, tr) => {
      const selectionMoved =
        tr.state.selection.main.head !== tr.startState.selection.main.head
      const metadataChanged = tr.effects.some((effect) => effect.is(refreshEmbedPreviews))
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

function buildEmbedDecorations(state: EditorView['state'], ctx: EmbedPreviewContext): DecorationSet {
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

      const embed = resolveImageEmbed(rawTarget, ctx.resolveLink)
      if (embed) {
        builder.add(
          line.from,
          Math.min(line.to + 1, state.doc.length),
          Decoration.replace({
            block: true,
            widget: new ImageEmbedWidget(ctx.getVault, embed),
          }),
        )
      }
      return false
    },
  })
  return builder.finish()
}

function resolveImageEmbed(
  rawTarget: string,
  resolveLink: (target: string) => LinkResolution,
): ImageEmbed | null {
  const pipe = rawTarget.indexOf('|')
  const target = (pipe === -1 ? rawTarget : rawTarget.slice(0, pipe)).trim()
  if (!target) return null

  const result = resolveLink(target)
  if (result.kind !== 'resolved' || !isImagePath(result.path)) return null
  const alt = (pipe === -1 ? '' : rawTarget.slice(pipe + 1)).trim() || result.path
  return { path: result.path, alt }
}

function isImagePath(path: string): boolean {
  const dot = path.lastIndexOf('.')
  return dot >= 0 && IMAGE_EXTS.has(path.slice(dot).toLowerCase())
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
  '.cm-embed[data-message]::after': {
    content: 'attr(data-message)',
    color: 'var(--text-muted)',
  },
})
