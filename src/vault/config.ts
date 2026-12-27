import type { StorageLike } from '../workspace/model.ts'
import { isVaultInternalPath, splitPath } from './adapters/VaultAdapter.ts'
import type { Vault } from './vault.ts'

export const DEFAULT_FILE_EXCLUDE_PATTERNS = [
  'node_modules',
  '.npm',
  'npm-cache',
  '.DS_Store',
  '._*',
  '.*',
] as const

export function parseFileExcludePatterns(value: string): string[] {
  return normalizeFileExcludePatterns(value.split(/[\n,，]/))
}

export function normalizeFileExcludePatterns(
  patterns: readonly string[],
): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const value of patterns) {
    const pattern = value.trim()
    const key = pattern.toLocaleLowerCase()
    if (
      !pattern ||
      pattern === '.' ||
      pattern === '..' ||
      pattern.includes('/') ||
      pattern.includes('\\') ||
      seen.has(key)
    )
      continue
    seen.add(key)
    result.push(pattern)
  }
  return result
}

export function createVaultPathFilter(
  patterns: readonly string[],
): (path: string) => boolean {
  const matchers = normalizeFileExcludePatterns(patterns).map(createNameMatcher)
  return (path) => {
    if (!isVaultPathStructurallyValid(path)) return false
    if (path === '') return true
    return !path
      .split('/')
      .some((segment) => matchers.some((matches) => matches(segment)))
  }
}

export function isVaultPathStructurallyValid(path: string): boolean {
  if (path === '') return true
  if (isVaultInternalPath(path)) return false
  return path.split('/').every((segment) => segment !== '' && segment !== '..')
}

function createNameMatcher(pattern: string): (name: string) => boolean {
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replaceAll('*', '.*')
    .replaceAll('?', '.')
  const expression = new RegExp(`^${source}$`, 'i')
  return (name) => expression.test(name)
}

// 预加载进内存快照的配置文件名（key 'cnote:<name>' ↔ '.cnote/<name>.json'）
const CONFIG_NAMES = [
  'workspace',
  'appearance',
  'community-plugins',
  'settings',
]
const FLUSH_DELAY = 300
const KEY_PREFIX = 'cnote:'

// .cnote 目录里逐级 mkdir（vault.write 要求父目录已存在）
async function ensureDir(vault: Vault, dir: string): Promise<void> {
  let current = ''
  for (const seg of splitPath(dir)) {
    current = current === '' ? seg : `${current}/${seg}`
    if (!(await vault.stat(current))) await vault.mkdir(current)
  }
}

// 把配置读进内存快照，同步供 StorageLike 消费，写入防抖异步刷回 .cnote/*.json。
export class VaultConfigStore implements StorageLike {
  private readonly vault: Vault
  private readonly dir: string
  private snapshot = new Map<string, string>()
  private dirty = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private flushPromise: Promise<void> | null = null

  constructor(vault: Vault, dir = '.cnote') {
    this.vault = vault
    this.dir = dir
  }

  /** Prepares .cnote and loads the synchronous configuration snapshot. */
  async initialize(): Promise<void> {
    await ensureDir(this.vault, this.dir)
    await ensureDir(this.vault, `${this.dir}/plugins`)
    const appearancePath = `${this.dir}/appearance.json`
    if (!(await this.vault.stat(appearancePath)))
      await this.vault.write(
        appearancePath,
        JSON.stringify({ theme: 'dark' }, null, 2),
      )
    const settingsPath = `${this.dir}/settings.json`
    if (!(await this.vault.stat(settingsPath)))
      await this.vault.write(
        settingsPath,
        JSON.stringify(
          {
            fileExcludePatterns: [...DEFAULT_FILE_EXCLUDE_PATTERNS],
            metadataCachePath: '.cnote/metadataCache',
          },
          null,
          2,
        ),
      )

    this.snapshot.clear()
    for (const name of CONFIG_NAMES) {
      try {
        this.snapshot.set(
          name,
          await this.vault.read(`${this.dir}/${name}.json`),
        )
      } catch {
        // 文件不存在：留空 → getItem 返回 null → 消费方用默认值
      }
    }
  }

  getItem(key: string): string | null {
    const name = this.nameFor(key)
    if (!name) return null
    return this.snapshot.get(name) ?? null
  }

  setItem(key: string, value: string): void {
    const name = this.nameFor(key)
    if (!name) return
    this.snapshot.set(name, value)
    this.dirty.add(name)
    this.schedule()
  }

  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.flushPromise) return this.flushPromise
    const flush = (async () => {
      while (this.dirty.size > 0) {
        for (const name of [...this.dirty]) {
          const value = this.snapshot.get(name) ?? ''
          let serialized = value
          try {
            serialized = JSON.stringify(JSON.parse(value), null, 2)
          } catch {
            // StorageLike can contain non-JSON values; preserve them verbatim.
          }
          await this.vault.write(`${this.dir}/${name}.json`, serialized)
          // 写入期间发生的新修改留给下一轮。
          if (this.snapshot.get(name) === value) this.dirty.delete(name)
        }
      }
    })()
    this.flushPromise = flush
    try {
      await flush
    } finally {
      if (this.flushPromise === flush) this.flushPromise = null
      if (this.dirty.size > 0) this.schedule()
      else if (this.timer !== null) { clearTimeout(this.timer); this.timer = null }
    }
  }

  async readPluginData(id: string): Promise<unknown | null> {
    try {
      return JSON.parse(
        await this.vault.read(`${this.dir}/plugins/${id}/data.json`),
      )
    } catch {
      return null
    }
  }

  async writePluginData(id: string, data: unknown): Promise<void> {
    const dir = `${this.dir}/plugins/${id}`
    await ensureDir(this.vault, dir)
    await this.vault.write(`${dir}/data.json`, JSON.stringify(data, null, 2))
  }

  dispose(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  private nameFor(key: string): string | null {
    return key.startsWith(KEY_PREFIX) ? key.slice(KEY_PREFIX.length) : null
  }

  private schedule(): void {
    if (this.timer !== null) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush().catch(error => console.error('Vault configuration save failed:', error))
    }, FLUSH_DELAY)
    ;(this.timer as unknown as { unref?: () => void }).unref?.()
  }
}
