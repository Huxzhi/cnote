import type {
  FileStat,
  VaultDirectoryBatch,
  VaultEntry,
  VaultScanOptions,
} from '../vault/vault.ts'

/** Storage contract implemented by WebDAV or another SyncPlugin remote. */
export interface SyncFileStore {
  /** Stable identity used to isolate publication locks and device sync state. */
  readonly cacheKey: string
  list(dirPath: string): Promise<VaultEntry[]>
  read(path: string): Promise<string>
  readBinary(path: string): Promise<Uint8Array>
  write(path: string, content: string): Promise<void>
  writeBinary(path: string, content: Uint8Array): Promise<void>
  stat(path: string): Promise<FileStat | null>
  scanAll?(options?: VaultScanOptions): Promise<VaultDirectoryBatch[]>
  mkdir(path: string): Promise<void>
  remove(path: string): Promise<void>
}
