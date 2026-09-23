import type {
  RemoteFileEntry,
  RemoteFileSource,
} from '../../../vault/adapters/opfs/RemoteFileSource.ts'
import type {
  GitHubSyncConfig,
  SyncConfig,
  WebDavSyncConfig,
} from './syncConfig.ts'

import { isSwapPath } from '../../../vault/adapters/fileSystemWrite.ts'

export type { RemoteFileEntry, RemoteFileSource }

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>

export function createRemoteProvider(
  config: Exclude<SyncConfig, { provider: 'none' }>,
  // Native Window.fetch must not receive a provider instance as its receiver.
  fetcher: FetchLike = (input, init) => globalThis.fetch(input, init),
): RemoteFileSource {
  return config.provider === 'webdav'
    ? new WebDavProvider(config, fetcher)
    : new GitHubProvider(config, fetcher)
}

class WebDavProvider implements RemoteFileSource {
  readonly id: string
  readonly readOnly = true
  private readonly config: WebDavSyncConfig
  private readonly fetcher: FetchLike
  private readonly root: URL

  constructor(config: WebDavSyncConfig, fetcher: FetchLike) {
    this.config = config
    this.fetcher = fetcher
    this.root = remoteRootUrl(config.endpoint, config.rootPath)
    this.id = `webdav:${this.root.href}:${config.authMode}:${config.username}`
  }

  async listFiles(): Promise<RemoteFileEntry[]> {
    const entries = new Map<string, RemoteFileEntry>()
    const pending = [this.root]
    const visited = new Set<string>()
    while (pending.length) {
      const directory = pending.shift()!
      if (visited.has(directory.href)) continue
      visited.add(directory.href)
      const response = await this.fetcher(directory, {
        method: 'PROPFIND',
        headers: {
          ...this.authHeaders(),
          Depth: '1',
          'Content-Type': 'application/xml; charset=utf-8',
        },
        body: '<?xml version="1.0"?><propfind xmlns="DAV:"><prop><resourcetype/><getcontentlength/><getetag/><getlastmodified/></prop></propfind>',
      })
      if (response.status !== 207)
        throw new Error(`WebDAV 文件列表请求失败（HTTP ${response.status}）`)
      const xml = await response.text()
      for (const entry of parseWebDavListing(xml, this.root, directory))
        entries.set(entry.path, entry)
      const document = new DOMParser().parseFromString(xml, 'application/xml')
      for (const item of elementsByLocalName(document, 'response')) {
        const type = firstByLocalName(item, 'resourcetype')
        const href = textByLocalName(item, 'href')
        if (!href || !type || !firstByLocalName(type, 'collection')) continue
        const url = new URL(href, directory)
        if (url.origin !== this.root.origin) continue
        const rootPath = decodeURIComponent(this.root.pathname).replace(/\/+$/, '')
        const path = decodeURIComponent(url.pathname).replace(/\/+$/, '')
        const current = decodeURIComponent(directory.pathname).replace(/\/+$/, '')
        if (!path.startsWith(`${rootPath}/`) || !path.startsWith(`${current}/`)) continue
        if (!isRemoteFilePath(path.slice(rootPath.length + 1))) continue
        url.pathname = url.pathname.replace(/\/+$/, '') + '/'
        url.search = ''
        url.hash = ''
        pending.push(url)
      }
    }
    return [...entries.values()].sort((a, b) => a.path.localeCompare(b.path))
  }

  async readFile(path: string): Promise<Uint8Array> {
    const response = await this.fetcher(resolveRemotePath(this.root, path), {
      headers: this.authHeaders(),
    })
    if (!response.ok)
      throw new Error(`下载 ${path} 失败（HTTP ${response.status}）`)
    return new Uint8Array(await response.arrayBuffer())
  }

  private authHeaders(): Record<string, string> {
    if (this.config.authMode === 'bearer')
      return { Authorization: `Bearer ${this.config.secret}` }
    const value = bytesToBase64(
      new TextEncoder().encode(`${this.config.username}:${this.config.secret}`),
    )
    return { Authorization: `Basic ${value}` }
  }
}

class GitHubProvider implements RemoteFileSource {
  readonly id: string
  readonly readOnly = true
  private readonly config: GitHubSyncConfig
  private readonly fetcher: FetchLike

  constructor(config: GitHubSyncConfig, fetcher: FetchLike) {
    this.config = config
    this.fetcher = fetcher
    this.id = `github:${config.owner}/${config.repository}:${config.branch}:${config.rootPath}`
  }

  async listFiles(): Promise<RemoteFileEntry[]> {
    const { owner, repository, branch, rootPath } = this.config
    const response = await this.fetcher(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      { headers: this.headers('application/vnd.github+json') },
    )
    if (!response.ok)
      throw await githubResponseError(response, 'GitHub 文件列表请求失败')
    const value = await response.json() as unknown
    if (!isRecord(value) || !Array.isArray(value.tree))
      throw new Error('GitHub 返回了无效的文件列表')
    if (value.truncated === true)
      return this.listSubtrees(typeof value.sha === 'string' ? value.sha : branch)
    const prefix = rootPath ? `${rootPath}/` : ''
    return value.tree.flatMap((item): RemoteFileEntry[] => {
      if (
        !isRecord(item) || item.type !== 'blob' ||
        typeof item.path !== 'string' || typeof item.sha !== 'string'
      )
        return []
      if (prefix && !item.path.startsWith(prefix)) return []
      const path = prefix ? item.path.slice(prefix.length) : item.path
      if (!isRemoteFilePath(path)) return []
      return [{
        path,
        size: typeof item.size === 'number' ? item.size : 0,
        revision: item.sha,
      }]
    }).sort((left, right) => left.path.localeCompare(right.path))
  }

  async readFile(path: string): Promise<Uint8Array> {
    const remotePath = joinRemotePath(this.config.rootPath, path)
    const response = await this.fetcher(
      `https://api.github.com/repos/${encodeURIComponent(this.config.owner)}/${encodeURIComponent(this.config.repository)}/contents/${encodePath(remotePath)}?ref=${encodeURIComponent(this.config.branch)}`,
      { headers: this.headers('application/vnd.github.raw') },
    )
    if (!response.ok)
      throw await githubResponseError(response, `下载 ${path} 失败`)
    return new Uint8Array(await response.arrayBuffer())
  }

  private headers(accept: string): Record<string, string> {
    return {
      Accept: accept,
      ...(this.config.token
        ? { Authorization: `Bearer ${this.config.token}` }
        : {}),
    }
  }

  private async listSubtrees(rootRef: string): Promise<RemoteFileEntry[]> {
    const { owner, repository, rootPath } = this.config
    const pending = [{ ref: rootRef, path: '' }]
    const files: RemoteFileEntry[] = []
    while (pending.length) {
      const directory = pending.shift()!
      const response = await this.fetcher(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/git/trees/${encodeURIComponent(directory.ref)}`,
        { headers: this.headers('application/vnd.github+json') },
      )
      if (!response.ok) throw await githubResponseError(response, 'GitHub 文件列表请求失败')
      const value: unknown = await response.json()
      if (!isRecord(value) || !Array.isArray(value.tree) || value.truncated === true)
        throw new Error('GitHub 返回了不完整的子目录，已保留上次同步目录')
      for (const item of value.tree) {
        if (!isRecord(item) || typeof item.path !== 'string' || typeof item.sha !== 'string') continue
        const path = directory.path + item.path
        if (!isRemoteFilePath(path)) continue
        if (item.type === 'tree') {
          if (!rootPath || path === rootPath || rootPath.startsWith(`${path}/`) || path.startsWith(`${rootPath}/`))
            pending.push({ ref: item.sha, path: `${path}/` })
        } else if (item.type === 'blob' && (!rootPath || path.startsWith(`${rootPath}/`))) {
          files.push({ path: rootPath ? path.slice(rootPath.length + 1) : path,
            size: typeof item.size === 'number' ? item.size : 0, revision: item.sha })
        }
      }
    }
    return files.sort((a, b) => a.path.localeCompare(b.path))
  }
}

async function githubResponseError(response: Response, operation: string): Promise<Error> {
  let message = ''
  try {
    const body: unknown = await response.json()
    if (isRecord(body) && typeof body.message === 'string') message = body.message
  } catch {
    // Proxies may return HTML or an empty body instead of GitHub JSON.
  }
  let hint = ''
  if (response.status === 403 || response.status === 429) {
    if (response.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(message) || response.status === 429) {
      hint = 'GitHub API 请求已被限流，请稍后重试；未配置 Token 时可在同步设置中添加 Token'
      const retryAfter = response.headers.get('retry-after')
      const reset = response.headers.get('x-ratelimit-reset')
      if (retryAfter && /^\d+$/.test(retryAfter)) hint += `；请至少等待 ${retryAfter} 秒`
      else if (reset && /^\d+$/.test(reset)) {
        const time = new Date(Number(reset) * 1000)
        if (Number.isFinite(time.getTime())) hint += `；额度重置时间：${time.toLocaleString()}`
      }
    } else if (/resource not accessible/i.test(message)) {
      hint = 'Token 权限不足，请确认已授权目标仓库，并具有 Contents: Read-only 权限'
    } else {
      hint = 'GitHub 拒绝访问，请检查 Token 的仓库授权、权限或组织访问限制'
    }
  } else if (response.status === 401) {
    hint = 'Token 无效或已过期，请在同步设置中更新'
  } else if (response.status === 404) {
    hint = '请检查仓库名、分支和文件路径；私有仓库还需检查 Token 访问权限'
  }
  return new Error([
    `${operation}（HTTP ${response.status}）`, hint, message.slice(0, 500),
  ].filter(Boolean).join('：'))
}

function parseWebDavListing(
  xml: string,
  root: URL,
  directory: URL,
): RemoteFileEntry[] {
  const parser = new DOMParser()
  const document = parser.parseFromString(xml, 'application/xml')
  if (document.querySelector('parsererror'))
    throw new Error('WebDAV 返回了无效的 XML')
  const rootPath = decodeURIComponent(root.pathname).replace(/\/+$/, '')
  const entries: RemoteFileEntry[] = []
  for (const response of elementsByLocalName(document, 'response')) {
    const href = textByLocalName(response, 'href')
    if (!href) continue
    const url = new URL(href, directory)
    if (url.origin !== root.origin) continue
    const decoded = decodeURIComponent(url.pathname).replace(/\/+$/, '')
    if (decoded === rootPath || !decoded.startsWith(`${rootPath}/`)) continue
    const path = decoded.slice(rootPath.length + 1)
    if (!isRemoteFilePath(path)) continue
    const resourceType = firstByLocalName(response, 'resourcetype')
    if (resourceType && firstByLocalName(resourceType, 'collection')) continue
    const sizeValue = Number(textByLocalName(response, 'getcontentlength') ?? 0)
    const etag = textByLocalName(response, 'getetag')?.trim()
    const lastModified = textByLocalName(response, 'getlastmodified')?.trim()
    const size = Number.isFinite(sizeValue) && sizeValue >= 0 ? sizeValue : 0
    entries.push({
      path,
      size,
      revision: etag
        ? `etag:${etag}`
        : `last-modified:${lastModified ?? 'unknown'}:size:${size}`,
    })
  }
  return entries.sort((left, right) => left.path.localeCompare(right.path))
}

function elementsByLocalName(
  root: Document | Element,
  name: string,
): Element[] {
  return [...root.getElementsByTagNameNS('*', name)]
}

function firstByLocalName(root: Element, name: string): Element | null {
  return root.getElementsByTagNameNS('*', name)[0] ?? null
}

function textByLocalName(root: Element, name: string): string | null {
  return firstByLocalName(root, name)?.textContent ?? null
}

function remoteRootUrl(endpoint: string, rootPath: string): URL {
  const root = new URL(endpoint)
  if (!root.pathname.endsWith('/')) root.pathname += '/'
  if (rootPath) root.pathname += `${encodePath(rootPath)}/`
  return root
}

function resolveRemotePath(root: URL, path: string): URL {
  if (!isRemoteFilePath(path)) throw new Error(`非法远程路径：${path}`)
  return new URL(encodePath(path), root)
}

function isRemoteFilePath(path: string): boolean {
  return path !== '' && !path.startsWith('/') &&
    !isSwapPath(path) &&
    !path.split('/').some((part) => !part || part === '.' || part === '..') &&
    path !== '.cnote/opfs-staging' &&
    !path.startsWith('.cnote/opfs-staging/')
}

function joinRemotePath(root: string, path: string): string {
  return root ? `${root}/${path}` : path
}

function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/')
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
