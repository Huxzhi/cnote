import { applyAppearance, readAppearance, setBackgroundImage, type AppearanceConfig } from '../theme.ts'
import type { VaultConfigStore } from '../vault/config.ts'
import type { Vault } from '../vault/vault.ts'

const BACKGROUND_IMAGE_DIR = '.cnote/backgrounds'

export interface BackgroundImageEntry {
  name: string
  path: string
}

export class VaultAppearance {
  private readonly vault: Vault
  private readonly configStore: VaultConfigStore
  private backgroundImages: BackgroundImageEntry[] = []
  private backgroundImageUrl: string | null = null

  constructor(vault: Vault, configStore: VaultConfigStore) {
    this.vault = vault
    this.configStore = configStore
  }

  async initialize(): Promise<void> {
    await Promise.all([
      this.loadBackgroundImages(),
      this.applyVaultAppearance(readAppearance(this.configStore)),
    ])
  }

  dispose(): void {
    this.releaseBackgroundImageUrl()
    this.backgroundImages = []
  }

  getBackgroundImages(): readonly BackgroundImageEntry[] {
    return this.backgroundImages
  }

  getBackgroundImageUrl(): string | null {
    return this.backgroundImageUrl
  }

  async importBackgroundImage(file: File): Promise<void> {
    if (!(await this.vault.stat(BACKGROUND_IMAGE_DIR)))
      await this.vault.mkdir(BACKGROUND_IMAGE_DIR)
    const name = await this.uniqueBackgroundImageName(file.name)
    const path = `${BACKGROUND_IMAGE_DIR}/${name}`
    await this.vault.writeBinary(
      path,
      new Uint8Array(await file.arrayBuffer()),
    )
    this.backgroundImages = [...this.backgroundImages, { name, path }].sort(
      (left, right) => left.name.localeCompare(right.name, 'zh-CN'),
    )
    await this.selectBackgroundImage(path)
  }

  async selectBackgroundImage(path: string | null): Promise<void> {
    if (path === null) {
      this.releaseBackgroundImageUrl()
      setBackgroundImage(this.configStore, null, null, null)
      return
    }
    const entry = this.backgroundImages.find((image) => image.path === path)
    if (!entry) throw new Error('背景图片不存在')
    const nextUrl = await this.createBackgroundImageUrl(path)
    const previousUrl = this.backgroundImageUrl
    this.backgroundImageUrl = nextUrl
    setBackgroundImage(this.configStore, entry.path, entry.name, nextUrl)
    if (previousUrl) URL.revokeObjectURL(previousUrl)
  }

  private async loadBackgroundImages(): Promise<void> {
    try {
      this.backgroundImages = (await this.vault.list(BACKGROUND_IMAGE_DIR))
        .filter(
          (entry) =>
            entry.kind === 'file' && isSupportedBackgroundImage(entry.name),
        )
        .map(({ name, path }) => ({ name, path }))
        .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))
    } catch {
      this.backgroundImages = []
    }
  }

  private async applyVaultAppearance(
    appearance: AppearanceConfig,
  ): Promise<void> {
    const selected = appearance.backgroundImagePath
    if (!selected) {
      applyAppearance(appearance, undefined, null)
      return
    }
    try {
      this.backgroundImageUrl = await this.createBackgroundImageUrl(selected)
      applyAppearance(appearance, undefined, this.backgroundImageUrl)
    } catch {
      this.backgroundImageUrl = null
      applyAppearance(appearance, undefined, null)
    }
  }

  private async createBackgroundImageUrl(path: string): Promise<string> {
    const bytes = await this.vault.readBinary(path)
    return URL.createObjectURL(
      new Blob([bytes.slice().buffer], {
        type: backgroundImageMimeType(path),
      }),
    )
  }

  private async uniqueBackgroundImageName(sourceName: string): Promise<string> {
    const safeName = sanitizeBackgroundImageName(sourceName)
    const dot = safeName.lastIndexOf('.')
    const stem = dot > 0 ? safeName.slice(0, dot) : safeName
    const extension = dot > 0 ? safeName.slice(dot) : ''
    let candidate = `${stem}${extension}`
    let suffix = 2
    while (await this.vault.stat(`${BACKGROUND_IMAGE_DIR}/${candidate}`)) {
      candidate = `${stem}-${suffix}${extension}`
      suffix += 1
    }
    return candidate
  }

  private releaseBackgroundImageUrl(): void {
    if (this.backgroundImageUrl)
      URL.revokeObjectURL(this.backgroundImageUrl)
    this.backgroundImageUrl = null
  }
}

function sanitizeBackgroundImageName(value: string): string {
  const normalized = value
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/[. ]+$/g, '')
    .slice(0, 160)
  return isSupportedBackgroundImage(normalized)
    ? normalized
    : `background-${Date.now()}.png`
}

function isSupportedBackgroundImage(path: string): boolean {
  return /\.(?:png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(path)
}

function backgroundImageMimeType(path: string): string {
  const extension = path.split('.').pop()?.toLowerCase()
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg'
  if (extension === 'svg') return 'image/svg+xml'
  if (extension === 'avif') return 'image/avif'
  if (extension === 'webp') return 'image/webp'
  if (extension === 'gif') return 'image/gif'
  if (extension === 'bmp') return 'image/bmp'
  return 'image/png'
}
