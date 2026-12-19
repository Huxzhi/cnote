export type SyncProvider = 'none' | 'webdav' | 'github'

export interface DisabledSyncConfig {
  provider: 'none'
}

export interface WebDavSyncConfig {
  provider: 'webdav'
  /** Absent on existing pull-only connections. */
  direct?: boolean
  /** Check file bytes when the server does not enforce HTTP preconditions. */
  openList?: boolean
  endpoint: string
  rootPath: string
  username: string
  secret: string
  authMode: 'basic' | 'bearer'
}

export interface GitHubSyncConfig {
  provider: 'github'
  owner: string
  repository: string
  branch: string
  rootPath: string
  token: string
}

export type SyncConfig =
  | DisabledSyncConfig
  | WebDavSyncConfig
  | GitHubSyncConfig

export const DEFAULT_SYNC_CONFIG: Readonly<DisabledSyncConfig> = {
  provider: 'none',
}

export function emptySyncConfig(provider: SyncProvider): SyncConfig {
  if (provider === 'webdav') {
    return {
      provider,
      endpoint: '',
      rootPath: '',
      username: '',
      secret: '',
      authMode: 'basic',
    }
  }
  if (provider === 'github') {
    return {
      provider,
      owner: '',
      repository: '',
      branch: 'main',
      rootPath: '',
      token: '',
    }
  }
  return { provider: 'none' }
}

export function normalizeSyncConfig(config: SyncConfig): SyncConfig {
  if (config.provider === 'webdav') {
    return {
      provider: 'webdav',
      ...(config.direct === true ? { direct: true } : {}),
      ...(config.direct && config.openList === true ? { openList: true } : {}),
      endpoint: config.endpoint.trim(),
      rootPath: normalizeRemoteRoot(config.rootPath),
      username: config.username.trim(),
      secret: config.secret,
      authMode: config.authMode === 'bearer' ? 'bearer' : 'basic',
    }
  }
  if (config.provider === 'github') {
    return {
      provider: 'github',
      owner: config.owner.trim(),
      repository: config.repository.trim(),
      branch: config.branch.trim() || 'main',
      rootPath: normalizeRemoteRoot(config.rootPath),
      token: config.token,
    }
  }
  return { provider: 'none' }
}

export function validateSyncConfig(config: SyncConfig): void {
  if (config.provider === 'none') throw new Error('尚未配置同步服务')
  if (config.provider === 'webdav') {
    validateRemoteRoot(config.rootPath)
    let url: URL
    try {
      url = new URL(config.endpoint)
    } catch {
      throw new Error('WebDAV 地址无效')
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:')
      throw new Error('WebDAV 地址必须使用 HTTP 或 HTTPS')
    if (config.direct && (url.username || url.password || url.search || url.hash ||
      config.rootPath.includes('//')))
      throw new Error('请使用不含凭据、查询参数或片段的 WebDAV 目录地址，并检查根目录')
    if (config.authMode === 'basic' && !config.username)
      throw new Error('Basic 认证需要用户名')
    if (!config.secret) throw new Error('请输入 WebDAV 密码或 Token')
    return
  }
  validateRemoteRoot(config.rootPath)
  if (!config.owner || !config.repository)
    throw new Error('请输入 GitHub 仓库所有者和仓库名')
  if (!config.branch) throw new Error('请输入 GitHub 分支')
}

function normalizeRemoteRoot(value: string): string {
  return value.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

function validateRemoteRoot(value: string): void {
  if (value.split('/').some((part) => part === '.' || part === '..'))
    throw new Error('远程根目录不能包含 . 或 ..')
}
