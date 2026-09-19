import type { App } from '../App.ts'
import { hashText } from '../lib/hash.ts'
import { Plugin, type PluginClass, type PluginManifest } from './plugins.ts'
import { validateContract } from './manifest.ts'
import type { PluginContext } from './context.ts'

export interface ExternalManifest extends PluginManifest {
  entry: 'main.js'
  version: string
  apiVersion: number
  execution: 'host'
  permissions: string[]
}
interface Package { manifest: ExternalManifest; code: string; css: string; hash: string }
const packages = new WeakMap<App, Map<string, Package>>()
const key = (app: App, id: string) => `cnote:plugin-trust:${JSON.stringify([app.vault.cacheKey, id])}`

export function parseExternalManifest(source: string, directory: string): ExternalManifest {
  const value = JSON.parse(source)
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    !/^[a-z0-9][a-z0-9-]*$/.test(directory) || value.id !== directory ||
    typeof value.name !== 'string' || !value.name.trim() || typeof value.description !== 'string' ||
    typeof value.version !== 'string' || value.apiVersion !== 1 || value.execution !== 'host' ||
    value.entry !== 'main.js' || !Array.isArray(value.permissions) || value.core !== undefined)
    throw new Error('无效的插件声明：需匹配目录 id、API 1、host、main.js 和权限列表；不能声明 core')
  for (const field of ['permissions', 'vaultPaths', 'networkOrigins', 'capabilities'])
    if (value[field] !== undefined && (!Array.isArray(value[field]) || value[field].some((item: unknown) => typeof item !== 'string')))
      throw new Error(`无效字段：${field}`)
  for (const field of ['dependencies', 'optionalDependencies'])
    if (value[field] !== undefined && (!value[field] || typeof value[field] !== 'object' || Array.isArray(value[field])))
      throw new Error(`无效字段：${field}`)
  for (const scope of value.vaultPaths ?? [])
    if (scope !== '**' && (!/^[^\\%?#\u0000-\u001f]+$/.test(scope) ||
      scope.split('/').some((part: string, i: number, all: string[]) => !part || part === '.' || part === '..' || (part.includes('*') && !(part === '**' && i === all.length - 1))) ||
      scope === '.cnote' || scope.startsWith('.cnote/'))) throw new Error('无效的 Vault 路径范围')
  for (const origin of value.networkOrigins ?? [])
    if (new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin) throw new Error('网络范围必须是 HTTPS origin')
  validateContract(value)
  return { ...value, defaultEnabled: false }
}

async function readPackage(app: App, id: string): Promise<Package> {
  const root = `.cnote/plugins/${id}`
  const read = async (name: string, optional = false) => {
    const stat = await app.vault.stat(`${root}/${name}`)
    if (!stat && optional) return ''
    if (!stat || stat.kind !== 'file' || stat.availability === 'remote') throw new Error(`${name} 尚未下载或不存在`)
    if (stat.size > 5 * 1024 * 1024) throw new Error(`${name} 超过 5 MiB 限制`)
    return app.vault.read(`${root}/${name}`)
  }
  const raw = await read('manifest.json'), code = await read('main.js'), css = await read('styles.css', true)
  return { manifest: parseExternalManifest(raw, id), code, css, hash: await hashText(JSON.stringify([raw, code, css])) }
}

export async function approveExternalPlugin(app: App, id: string): Promise<void> {
  const pkg = packages.get(app)?.get(id)
  if (!pkg) throw new Error('请先扫描插件目录')
  const fresh = await readPackage(app, id)
  if (fresh.hash !== pkg.hash) throw new Error('插件代码已变化，请重新扫描后确认')
  localStorage.setItem(key(app, id), pkg.hash)
}
export function revokeExternalPlugin(app: App, id: string): void { localStorage.removeItem(key(app, id)) }

export async function discoverExternalPlugins(app: App, reserved: Set<string>): Promise<{ plugins: PluginClass[]; errors: string[] }> {
  const found = new Map<string, Package>(), plugins: PluginClass[] = [], errors: string[] = []
  const root = '.cnote/plugins'
  if (!(await app.vault.stat(root))) { packages.set(app, found); return { plugins, errors } }
  for (const directory of await app.vault.list(root)) {
    if (directory.kind !== 'folder') continue
    const id = directory.name
    try {
      if (!(await app.vault.stat(`${root}/${id}/manifest.json`))) continue
      if (reserved.has(id)) throw new Error('插件 ID 与内置插件重复')
      const pkg = await readPackage(app, id)
      found.set(id, pkg)
      class ExternalPlugin extends Plugin {
        static manifest = pkg.manifest
        async onload(): Promise<void> {
          const fresh = await readPackage(this.app, id)
          if (fresh.hash !== pkg.hash) throw new Error('插件代码已变化，请停用并重新扫描')
          if (localStorage.getItem(key(this.app, id)) !== pkg.hash) throw new Error('此设备尚未信任当前版本，请在插件设置中确认')
          const url = URL.createObjectURL(new Blob([pkg.code], { type: 'text/javascript' }))
          this.register(() => URL.revokeObjectURL(url))
          const module = await import(/* @vite-ignore */ url) as { default?: { activate?: (ctx: PluginContext) => void | (() => void) | Promise<void | (() => void)> } }
          if (this.signal.aborted) return
          if (typeof module.default?.activate !== 'function') throw new Error('main.js 必须默认导出包含 activate(ctx) 的对象')
          if (pkg.css) {
            const style = document.createElement('style')
            style.dataset.plugin = id; style.textContent = pkg.css; document.head.appendChild(style)
            this.register(() => style.remove())
          }
          const dispose = await module.default.activate(this.context)
          if (typeof dispose === 'function') this.register(dispose)
        }
      }
      plugins.push(ExternalPlugin)
    } catch (error) { errors.push(`${id}: ${error instanceof Error ? error.message : String(error)}`) }
  }
  packages.set(app, found)
  return { plugins, errors }
}
