/**
 * Recursive Vault scanner. Produces deterministic, Vault-relative file and
 * directory lists while enforcing exclude rules, containment and `maxFiles`.
 * @module dsh-vault-index/scanner
 */

import type {
  FileSystem,
  FsDirEntry,
  FsTarget,
  FsVersion,
} from '@deepseek-ai/dsh-fs'
import picomatch from 'picomatch'
import type { VaultFileError } from './errors.ts'
import { VaultIndexError, fsErrorCode } from './errors.ts'

export interface ScanFileEntry {
  path: string
  target: FsTarget
  size: number
  /** Missing when the provider does not expose a cheap version. */
  version?: FsVersion
}

export interface ScanDirectory {
  path: string
  target: FsTarget
}

export interface ScanResult {
  files: ScanFileEntry[]
  directories: ScanDirectory[]
  errors: VaultFileError[]
}

export interface ScanOptions {
  exclude: readonly string[]
  /** Paths that are invisible to both the index and the file API. */
  blocked?: readonly string[]
  maxFiles: number
  /** Parallel `listDir` calls; scanner-owned default keeps Host load bounded. */
  concurrency?: number
}

export type Matcher = (value: string) => boolean

export function compileExclude(patterns: readonly string[]): Matcher[] {
  return patterns.map((pattern) => picomatch(pattern, { dot: true }))
}

/**
 * Match exclude patterns by path segment, so `.git` excludes the directory at
 * any depth and `*.tmp` excludes matching files without treating the whole
 * relative path as one glob.
 */
export function isExcludedPath(
  relativePath: string,
  matchers: readonly Matcher[],
): boolean {
  if (matchers.length === 0) return false
  const segments = relativePath.split('/')
  for (const matcher of matchers) {
    if (matcher(relativePath)) return true
    for (const segment of segments) {
      if (matcher(segment)) return true
    }
  }
  return false
}

export function scanVault(
  fs: FileSystem,
  root: FsTarget,
  options: ScanOptions,
  signal: AbortSignal,
): Promise<ScanResult> {
  return scanSubtree(fs, root, '', options, signal)
}

/** Scan a Vault subdirectory; returned paths are prefixed with `basePath`. */
export async function scanSubtree(
  fs: FileSystem,
  root: FsTarget,
  basePath: string,
  options: ScanOptions,
  signal: AbortSignal,
): Promise<ScanResult> {
  const matchers = compileExclude(options.exclude)
  const blocked = compileExclude(options.blocked ?? [])
  const concurrency = Math.max(1, Math.min(8, options.concurrency ?? 6))
  const files: ScanFileEntry[] = []
  const directories: ScanDirectory[] = [{ path: basePath, target: root }]
  const errors: VaultFileError[] = []
  const pending: ScanDirectory[] = [{ path: basePath, target: root }]

  while (pending.length > 0) {
    throwIfAborted(signal)
    const batch = pending.splice(0, concurrency)
    const listings = await Promise.all(
      batch.map(async (directory) => {
        try {
          const children = await fs.listDir(directory.target, signal)
          return { directory, children, error: null }
        } catch (error) {
          if (signal.aborted) throw abortError()
          return {
            directory,
            children: [] as FsDirEntry[],
            error,
          }
        }
      }),
    )

    for (const listing of listings) {
      if (listing.error) {
        if (listing.directory.path === basePath) {
          throw fsFailure(listing.error, listing.directory.path)
        }
        errors.push({
          path: listing.directory.path,
          code: 'VAULT_IO_ERROR',
          message: `无法读取目录：${errorMessage(listing.error)}`,
        })
        continue
      }
      const children = [...listing.children].sort((a, b) =>
        a.name.localeCompare(b.name),
      )
      for (const child of children) {
        const childPath = listing.directory.path
          ? `${listing.directory.path}/${child.name}`
          : child.name
        if (isExcludedPath(childPath, blocked)) continue
        if (isExcludedPath(childPath, matchers)) continue
        if (!fs.contains(root, child.target)) continue

        if (child.type === 'directory') {
          pending.push({ path: childPath, target: child.target })
          directories.push({ path: childPath, target: child.target })
        } else if (child.type === 'file') {
          files.push({
            path: childPath,
            target: child.target,
            size: child.size ?? 0,
            ...(child.version ? { version: child.version } : {}),
          })
          if (files.length > options.maxFiles) {
            throw new VaultIndexError(
              'VAULT_LIMIT_EXCEEDED',
              `Vault 文件数超过上限 ${options.maxFiles}`,
            )
          }
        }
      }
    }
  }

  files.sort((a, b) => a.path.localeCompare(b.path))
  directories.sort((a, b) => a.path.localeCompare(b.path))
  return { files, directories, errors }
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortError()
}

function abortError(): VaultIndexError {
  return new VaultIndexError('VAULT_SCAN_ABORTED', '扫描已取消')
}

function errorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.length > 200 ? `${text.slice(0, 200)}…` : text
}

function fsFailure(error: unknown, path: string): VaultIndexError {
  const code = fsErrorCode(error)
  const message = errorMessage(error)
  return new VaultIndexError(code, message, path, { cause: error })
}
