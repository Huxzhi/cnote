/**
 * Plugin configuration: the schemastery `Config` form projected by DSH's
 * settings UI, plus a normalized, immutable runtime snapshot.
 *
 * Every field is `volatile`, so the settings form can commit it without
 * remounting the plugin; the service listens for `loader/volatile-update`.
 * @module dsh-vault-index/config
 */

import os from 'node:os'
import path from 'node:path'
import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'

export type WatchMode = 'auto' | 'directories' | 'poll' | 'off'

export interface Config {
  vaultPath: Volatile<string>
  exclude: Volatile<string[]>
  blockedPaths: Volatile<string[]>
  watchMode: Volatile<WatchMode>
  debounceMs: Volatile<number>
  pollIntervalMs: Volatile<number>
  maxFiles: Volatile<number>
  maxNoteBytes: Volatile<number>
  maxDirectoryWatchers: Volatile<number>
  parseImageDimensions: Volatile<boolean>
}

export const DEFAULT_EXCLUDE = [
  '.git',
  '.obsidian',
  'node_modules',
  '.trash',
]

export const DEFAULT_BLOCKED = [
  '.git',
  '.obsidian',
  'node_modules',
  '.trash',
  '.dsh',
]

export const Config = z.object({
  vaultPath: z
    .string()
    .default('')
    .description('Vault 根目录的绝对路径；留空表示未配置')
    .volatile(),
  exclude: z
    .array(z.string())
    .default([...DEFAULT_EXCLUDE])
    .description('不进入索引的路径规则；支持 * 和 ?')
    .volatile(),
  blockedPaths: z
    .array(z.string())
    .default([...DEFAULT_BLOCKED])
    .description('屏蔽读写的路径规则；命中后索引、读取和写入都拒绝')
    .volatile(),
  watchMode: z
    .union(['auto', 'directories', 'poll', 'off'])
    .default('auto')
    .description('auto：目录数在限额内用目录 watcher，否则轮询')
    .volatile(),
  debounceMs: z
    .number()
    .min(100)
    .max(5000)
    .default(300)
    .description('目录变化合并窗口（毫秒）')
    .volatile(),
  pollIntervalMs: z
    .number()
    .min(1000)
    .max(300_000)
    .default(5000)
    .description('轮询扫描间隔（毫秒）')
    .volatile(),
  maxFiles: z
    .number()
    .min(1)
    .max(200_000)
    .default(50_000)
    .description('单个 Vault 允许索引的最大文件数')
    .volatile(),
  maxNoteBytes: z
    .number()
    .min(1024)
    .max(64 * 1024 * 1024)
    .default(2 * 1024 * 1024)
    .description('读取正文的 Markdown 大小上限（字节）')
    .volatile(),
  maxDirectoryWatchers: z
    .number()
    .min(0)
    .max(4096)
    .default(256)
    .description('目录 watcher 数量上限；超过则整体降级为轮询')
    .volatile(),
  parseImageDimensions: z
    .boolean()
    .default(true)
    .description('读取图片头部以记录宽高')
    .volatile(),
})

/** Immutable, validated configuration used for one operation. */
export interface VaultConfigSnapshot {
  /** Absolute path, or `''` when unconfigured. */
  vaultPath: string
  /** Set when the configured path is syntactically unusable. */
  pathError: string | null
  exclude: readonly string[]
  blockedPaths: readonly string[]
  watchMode: WatchMode
  debounceMs: number
  pollIntervalMs: number
  maxFiles: number
  maxNoteBytes: number
  maxDirectoryWatchers: number
  parseImageDimensions: boolean
}

export function readConfig(config: Config): VaultConfigSnapshot {
  const rawPath = config.vaultPath?.get() ?? ''
  const resolved = resolveConfiguredPath(rawPath)
  return Object.freeze({
    vaultPath: resolved.path,
    pathError: resolved.error,
    exclude: Object.freeze(sanitizeExclude(config.exclude?.get() ?? [])),
    blockedPaths: Object.freeze(
      sanitizeExclude(config.blockedPaths?.get() ?? []),
    ),
    watchMode: normalizeWatchMode(config.watchMode?.get()),
    debounceMs: clamp(config.debounceMs?.get(), 100, 5000, 300),
    pollIntervalMs: clamp(
      config.pollIntervalMs?.get(),
      1000,
      300_000,
      5000,
    ),
    maxFiles: clamp(config.maxFiles?.get(), 1, 200_000, 50_000),
    maxNoteBytes: clamp(
      config.maxNoteBytes?.get(),
      1024,
      64 * 1024 * 1024,
      2 * 1024 * 1024,
    ),
    maxDirectoryWatchers: clamp(
      config.maxDirectoryWatchers?.get(),
      0,
      4096,
      256,
    ),
    parseImageDimensions: config.parseImageDimensions?.get() ?? true,
  })
}

/** Expand `~` and resolve a user-configured Vault path. */
export function resolveConfiguredPath(raw: string): {
  path: string
  error: string | null
} {
  const trimmed = raw.trim()
  if (trimmed === '') return { path: '', error: null }
  if (trimmed.includes('\0')) {
    return { path: '', error: 'Vault 路径包含空字符' }
  }
  const expanded = expandHome(trimmed)
  if (!path.isAbsolute(expanded)) {
    return { path: '', error: 'Vault 路径必须是绝对路径' }
  }
  return { path: path.resolve(expanded), error: null }
}

export function expandHome(input: string): string {
  if (input === '~') return os.homedir()
  if (input.startsWith('~/') || input.startsWith('~\\')) {
    return path.join(os.homedir(), input.slice(2))
  }
  return input
}

/** Drop patterns that could escape the Vault or silently disable indexing. */
export function sanitizeExclude(patterns: readonly string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const pattern of patterns) {
    const value = pattern.trim().replaceAll('\\', '/')
    if (value === '' || value.startsWith('!') || value.includes('\0')) continue
    if (path.posix.isAbsolute(value) || /^[a-zA-Z]:\//.test(value)) continue
    if (value.split('/').includes('..')) continue
    if (seen.has(value)) continue
    seen.add(value)
    out.push(value)
  }
  return out
}

function normalizeWatchMode(value: string | undefined): WatchMode {
  return value === 'directories' || value === 'poll' || value === 'off'
    ? value
    : 'auto'
}

function clamp(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(value)))
}
