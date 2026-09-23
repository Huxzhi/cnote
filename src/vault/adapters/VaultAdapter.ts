import { Events } from '../../events.ts'
import { isSwapPath } from './fileSystemWrite.ts'

// Raw file storage. Paths are POSIX-style and relative to the Vault root.
export interface VaultEntry {
  name: string
  path: string
  kind: 'file' | 'folder'
}

export interface FileIdentity {
  mtime: number
  size: number
  /** Optional adapter-native identity used to detect unchanged file content. */
  sourceRevision?: string
  /** Remote means the logical file is known but its body is not local yet. */
  availability?: 'local' | 'remote'
}

export interface VaultArchiveChange {
  root: string
  headHash: string
  generation: number
}

export interface VaultMutationOptions {
  /** User changes are synchronized per path; cache archives publish as a unit. */
  origin?: 'user' | 'remote-download' | 'metadata-cache'
  archiveChange?: VaultArchiveChange
  /** Reject a text write when the current file no longer has this identity. */
  expectedContentHash?: string
  /** Optional already-computed identity for the content being written. */
  contentHash?: string
}

export interface FileStat extends FileIdentity {
  kind: 'file' | 'folder'
}

export interface ScannedVaultEntry extends VaultEntry {
  stat: FileStat
}

export interface VaultDirectoryBatch {
  dir: string
  entries: ScannedVaultEntry[]
}

export interface VaultScanOptions {
  concurrency?: number
  include?: (entry: VaultEntry) => boolean
  onDirectory?: (batch: VaultDirectoryBatch) => void
}

export interface VaultCapabilities {
  watch: boolean
  conditionalWrite?: boolean
}

export interface VaultFileTreeStatus {
  /** Whether file bodies can exist only on a remote source. */
  hasRemoteFiles: boolean
  refreshFailed: boolean
  hasSavedRemoteTree: boolean
}

export type VaultObservedChange =
  | { type: 'create' | 'modify' | 'delete'; path: string }
  | { type: 'rename'; oldPath: string; newPath: string }
  | { type: 'rescan' }

export type VaultEvents = {
  create: (path: string) => void
  modify: (path: string) => void
  delete: (path: string) => void
  rename: (oldPath: string, newPath: string) => void
  rescan: () => void
  'structure-change': (dirs: readonly string[]) => void
  'entry-change': (paths: readonly string[]) => void
  resolved: () => void
}

export type VaultTreeEntry = Readonly<ScannedVaultEntry>

/** Raw storage contract implemented by local-folder and OPFS adapters. */
export abstract class VaultAdapter extends Events<VaultEvents> {
  getFileTreeStatus(): VaultFileTreeStatus {
    return { hasRemoteFiles: false, refreshFailed: false, hasSavedRemoteTree: false }
  }

  async refreshFileTreeSource(): Promise<void> {}
  readonly files = new Map<string, ScannedVaultEntry>()
  readonly watchers = new Map<string, number>()
  abstract readonly cacheKey: string
  abstract readonly capabilities: VaultCapabilities
  abstract list(dirPath: string): Promise<VaultEntry[]>
  abstract read(path: string): Promise<string>
  abstract readBinary(path: string): Promise<Uint8Array>
  abstract write(
    path: string,
    content: string,
    options?: VaultMutationOptions,
  ): Promise<void>
  abstract writeBinary(
    path: string,
    content: Uint8Array,
    options?: VaultMutationOptions,
  ): Promise<void>
  abstract stat(path: string): Promise<FileStat | null>
  scanAll?(options?: VaultScanOptions): Promise<VaultDirectoryBatch[]>
  startWatching(): (() => void) | null {
    return null
  }
  abstract mkdir(path: string, options?: VaultMutationOptions): Promise<void>
  abstract rename(
    oldPath: string,
    newPath: string,
    options?: VaultMutationOptions,
  ): Promise<void>
  abstract remove(path: string, options?: VaultMutationOptions): Promise<void>

  watchFile(path: string): () => void {
    this.watchers.set(path, (this.watchers.get(path) ?? 0) + 1)
    let active = true
    return () => {
      if (!active) return
      active = false
      const count = this.watchers.get(path) ?? 0
      if (count <= 1) this.watchers.delete(path)
      else this.watchers.set(path, count - 1)
    }
  }

  protected publishObservedChanges(
    changes: readonly VaultObservedChange[],
  ): void {
    for (const change of changes) {
      switch (change.type) {
        case 'create':
        case 'modify':
        case 'delete':
          if (isSwapPath(change.path)) break
          this.trigger(change.type, change.path)
          break
        case 'rename':
          if (isSwapPath(change.oldPath) || isSwapPath(change.newPath)) {
            // A swap committed to its destination can replace an existing file.
            // Rescan instead of publishing a rename from a hidden source.
            if (isSwapPath(change.oldPath) !== isSwapPath(change.newPath))
              this.trigger('rescan')
            break
          }
          this.trigger('rename', change.oldPath, change.newPath)
          break
        case 'rescan':
          this.trigger('rescan')
          break
      }
    }
  }
}

export function isValidName(name: string): boolean {
  return name.length > 0 && name !== '.' && name !== '..' && !name.includes('/')
}

export function joinPath(dir: string, name: string): string {
  return dir === '' ? name : `${dir}/${name}`
}

export function dirname(path: string): string {
  const i = path.lastIndexOf('/')
  return i === -1 ? '' : path.slice(0, i)
}

export function basename(path: string): string {
  const i = path.lastIndexOf('/')
  return i === -1 ? path : path.slice(i + 1)
}

export function withDefaultExtension(name: string, extension: string): string {
  if (name.lastIndexOf('.') > 0) return name
  const suffix = extension.startsWith('.') ? extension : `.${extension}`
  return `${name}${suffix}`
}

export function findAvailableName(
  preferred: string,
  exists: (name: string) => boolean,
): string {
  if (!exists(preferred)) return preferred
  const dot = preferred.lastIndexOf('.')
  const hasExtension = dot > 0
  const stem = hasExtension ? preferred.slice(0, dot) : preferred
  const extension = hasExtension ? preferred.slice(dot) : ''
  let suffix = 2
  while (exists(`${stem} ${suffix}${extension}`)) suffix++
  return `${stem} ${suffix}${extension}`
}

export function splitPath(path: string): string[] {
  return path === '' ? [] : path.split('/')
}

export function isVaultInternalPath(path: string): boolean {
  return path === '.cnote' || path.startsWith('.cnote/')
}

export function isUserVaultPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value !== '' &&
    !isVaultInternalPath(value) &&
    !value.split('/').includes('..')
  )
}
