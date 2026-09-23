import { FileView } from '../../../components/FileView.ts'
import type { WorkspaceLeaf } from '../../../workspace/runtime.ts'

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

interface ImageLeafState {
  path: string
}

export class ImageView extends FileView {
  override readonly presentation = 'image' as const
  private setStateHandler: (state: unknown) => void | Promise<void> = () => {}
  private closeHandler: () => void = () => {}

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    const app = this.app
    this.contentEl.className = 'workspace-view-content image-viewer'
    const el = this.contentEl

    const img = document.createElement('img')
    img.className = 'image-viewer__img'
    el.appendChild(img)

    let objectUrl: string | null = null
    let loadVersion = 0
    let path = ''
    const requestLayout = () => this.requestLayout()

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
      const vault = app.vault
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
        requestLayout()
      } catch (error) {
        if (version === loadVersion)
          showMessage(error instanceof Error ? error.message : `无法打开图片: ${target}`)
      }
    }

    this.setStateHandler = (state: unknown) => {
      const s = state as ImageLeafState | null
      if (s && typeof s.path === 'string' && s.path !== '') return load(s.path)
      else showMessage('无效的图片路径')
    }
    this.closeHandler = () => {
      loadVersion++
      clearObjectUrl()
    }
  }

  getViewType(): string {
    return 'image'
  }

  protected onLoadFile(file: string): void | Promise<void> {
    return this.setStateHandler({ path: file })
  }

  protected override onFileError(_message: string): void {
    this.setStateHandler(null)
  }

  onClose(): void {
    super.onClose()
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
