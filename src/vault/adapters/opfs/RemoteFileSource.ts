/** A remote file known to an OPFS working copy. */
export interface RemoteFileEntry {
  folder?: boolean
  path: string
  size: number
  /** Provider-native revision, for example a GitHub blob SHA or WebDAV ETag. */
  revision: string
}

/**
 * Read-only remote side consumed by OpfsVault.
 *
 * Protocol implementations live in SyncPlugin. Vault and MetadataCache never
 * need to know whether the bytes came from GitHub, WebDAV, or another provider.
 */
export interface RemoteFileSource {
  readonly id: string
  readonly readOnly: boolean
  listFiles(): Promise<RemoteFileEntry[]>
  readFile(path: string, revision?: string): Promise<Uint8Array>
  /** Runs under the local write lock once the downloaded bytes are in OPFS. */
  onMaterialized?(path: string, bytes: Uint8Array, revision: string): Promise<void>
}
