import { View } from '../../../components/View.ts'
import type { Vault } from '../../../vault/vault.ts'
import type { WorkspaceLeaf } from '../../../workspace/workspace.ts'

export const IMAGE_EXTENSIONS = [
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'bmp',
  'ico',
  'avif',
]

export interface ImageViewerContext {
  getVault(): Vault | null
}

interface ImageLeafState {
  path: string
}

export class ImageView extends View {
  private getStateHandler: () => unknown = () => null
  private setStateHandler: (state: unknown) => void = () => {}
  private closeHandler: () => void = () => {}

  constructor(leaf: WorkspaceLeaf, ctx: ImageViewerContext) {
    super(leaf)
    this.containerEl.className = 'workspace-view image-viewer'
    const el = this.containerEl

    const img = document.createElement('img')
    img.className = 'image-viewer__img'
    el.appendChild(img)

    let objectUrl: string | null = null
    let loadVersion = 0
    let path = ''

    function clearObjectUrl(): void {
      if (!objectUrl) return
      URL.revokeObjectURL(objectUrl)
      objectUrl = null
    }

    function showMessage(text: string): void {
      clearObjectUrl()
      img.removeAttribute('src')
      img.alt = text
      el.dataset.message = text
    }

    async function load(target: string): Promise<void> {
      path = target
      const version = ++loadVersion
      const vault = ctx.getVault()
      if (!vault) {
        showMessage('尚未打开文件夹')
        return
      }
      try {
        const bytes = await vault.readBinary(target)
        if (version !== loadVersion) return
        clearObjectUrl()
        objectUrl = URL.createObjectURL(
          new Blob([toArrayBuffer(bytes)], { type: mimeTypeForPath(path) }),
        )
        img.src = objectUrl
        img.alt = target
        delete el.dataset.message
      } catch {
        if (version === loadVersion) showMessage(`无法打开图片: ${target}`)
      }
    }

    this.setStateHandler = (state: unknown) => {
      const s = state as ImageLeafState | null
      if (s && typeof s.path === 'string' && s.path !== '') void load(s.path)
      else showMessage('无效的图片路径')
    }
    this.getStateHandler = () => ({ path })
    this.closeHandler = () => {
      loadVersion++
      clearObjectUrl()
    }
  }

  getViewType(): string {
    return 'image'
  }

  setState(state: unknown): void {
    this.setStateHandler(state)
  }

  getState(): unknown {
    return this.getStateHandler()
  }

  onClose(): void {
    this.closeHandler()
  }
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
