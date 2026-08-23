import type {
  RemoteFileEntry,
  RemoteFileSource,
} from '../../../vault/adapters/opfs/RemoteFileSource.ts'
import type {
  GitHubSyncConfig,
  SyncConfig,
  WebDavSyncConfig,
} from './syncConfig.ts'

export type { RemoteFileEntry, RemoteFileSource }

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>

export function createRemoteProvider(
  config: Exclude<SyncConfig, { provider: 'none' }>,
  fetcher: FetchLike = fetch,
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
    const response = await this.fetcher(this.root, {
      method: 'PROPFIND',
      headers: {
        ...this.authHeaders(),
        Depth: 'infinity',
        'Content-Type': 'application/xml; charset=utf-8',
      },
      body: '<?xml version="1.0"?><propfind xmlns="DAV:"><prop><resourcetype/><getcontentlength/><getetag/><getlastmodified/></prop></propfind>',
    })
    if (response.status !== 207)
      throw new Error(`WebDAV 文件列表请求失败（HTTP ${response.status}）`)
    return parseWebDavListing(await response.text(), this.root)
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
      throw new Error(`GitHub 文件列表请求失败（HTTP ${response.status}）`)
    const value = await response.json() as unknown
    if (!isRecord(value) || !Array.isArray(value.tree))
      throw new Error('GitHub 返回了无效的文件列表')
    if (value.truncated === true)
      throw new Error('GitHub 文件树过大，无法安全地完成本次同步')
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
      throw new Error(`下载 ${path} 失败（HTTP ${response.status}）`)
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
}

function parseWebDavListing(
  xml: string,
  root: URL,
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
    const url = new URL(href, root)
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
