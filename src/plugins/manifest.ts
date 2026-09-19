export const PLUGIN_API_VERSION = 1
export const DATA_CAPABILITIES = ['metadata.tags', 'metadata.links', 'metadata.properties', 'metadata.lists'] as const
export const PERMISSIONS = ['metadata.read', 'vault.read', 'vault.write', 'vault.delete', 'network.fetch', 'clipboard.write', 'ui.commands', 'ui.views', 'editor.extension'] as const

export interface PluginContract {
  version?: string
  apiVersion?: number
  execution?: string
  permissions?: readonly string[]
  vaultPaths?: readonly string[]
  networkOrigins?: readonly string[]
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  capabilities?: readonly string[]
}

export function compatibleVersion(version: string, range: string): boolean {
  const pattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
  if (!pattern.test(version)) return false
  if (range === '*') return true
  const lower = range.startsWith('^') ? range.slice(1) : range
  if (!pattern.test(lower)) return false
  if (!range.startsWith('^')) return version === lower
  const a = version.split('.').map(Number), b = lower.split('.').map(Number)
  const pivot = b[0] ? 0 : b[1] ? 1 : 2
  return a.slice(0, pivot + 1).every((n, i) => n === b[i]) &&
    (a[1] > b[1] || (a[1] === b[1] && a[2] >= b[2]))
}

export function validateContract(manifest: PluginContract): void {
  if (manifest.version !== undefined && !compatibleVersion(manifest.version, '*')) throw new Error('无效的插件版本')
  if (manifest.apiVersion !== undefined && manifest.apiVersion !== PLUGIN_API_VERSION) throw new Error('不支持的插件 API 版本')
  if (manifest.execution !== undefined && manifest.execution !== 'host') throw new Error('当前仅支持可信 host 插件，不支持沙箱插件')
  for (const permission of manifest.permissions ?? [])
    if (!(PERMISSIONS as readonly string[]).includes(permission)) throw new Error(`不支持的权限：${permission}`)
  for (const capability of manifest.capabilities ?? [])
    if (!(DATA_CAPABILITIES as readonly string[]).includes(capability)) throw new Error(`缺少数据能力：${capability}`)
  for (const deps of [manifest.dependencies, manifest.optionalDependencies])
    for (const [id, range] of Object.entries(deps ?? {})) {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || typeof range !== 'string' ||
        !(range === '*' || compatibleVersion(range.replace(/^\^/, ''), '*')))
        throw new Error(`无效的依赖声明：${id}`)
    }
}

/** No traversal, configuration access, or ambiguous URL-encoded separators. */
export function checkPluginPath(path: string, scopes: readonly string[] = []): void {
  if (!path || path.includes('\\') || /[%?#\u0000-\u001f]/.test(path) ||
    path.split('/').some(part => !part || part === '.' || part === '..') ||
    path === '.cnote' || path.startsWith('.cnote/')) throw new Error('不允许访问此路径')
  if (!scopes.some(scope => scope === '**' || path === scope ||
    (scope.endsWith('/**') && (path === scope.slice(0, -3) || path.startsWith(scope.slice(0, -2)))))) throw new Error(`路径未授权：${path}`)
}
