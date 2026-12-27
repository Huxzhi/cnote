import type { Plugin } from './plugins.ts'
import type { Command } from '../commands.ts'
import type { ViewFactory } from '../workspace/workspace.ts'
import type { MarkdownEditorApi, MarkdownEditorExtensionFactory } from './core/editor/cm6/extensionRegistry.ts'
import { checkPluginPath } from './manifest.ts'
import { pluginSdk } from './sdk.ts'

/** Host API checks are development boundaries, not isolation from host JavaScript. */
export function createPluginContext(plugin: Plugin) {
  const app = plugin.app, manifest = plugin.manifest
  const allow = (permission: string) => {
    if (plugin.signal.aborted) throw new Error('插件已卸载')
    if (!manifest.permissions?.includes(permission)) throw new Error(`插件未声明权限：${permission}`)
  }
  const path = (permission: string, value: string) => { allow(permission); checkPluginPath(value, manifest.vaultPaths) }
  const requireMetadata = () => {
    allow('metadata.read')
    if (!app.metadataCache.initialized) throw new Error('MetadataCache 尚未初始化，请在 onResolved 后读取数据')
  }
  return Object.freeze({
    id: manifest.id,
    sdk: pluginSdk,
    signal: plugin.signal,
    register: (dispose: () => void) => plugin.register(dispose),
    data: {
      load: () => { if (plugin.signal.aborted) throw new Error('插件已卸载'); return app.readPluginData(manifest.id) },
      save: (value: unknown) => { if (plugin.signal.aborted) throw new Error('插件已卸载'); return app.writePluginData(manifest.id, value) },
    },
    metadata: {
      get initialized() { allow('metadata.read'); return app.metadataCache.initialized },
      getIndexingStatus: () => { allow('metadata.read'); return app.metadataCache.getIndexingStatus() },
      whenReady: () => { allow('metadata.read'); return app.metadataCache.whenReady() },
      whenSettled: () => { allow('metadata.read'); return app.metadataCache.whenSettled() },
      onResolve: (callback: (file: string) => void) => { allow('metadata.read'); plugin.register(app.metadataCache.on('resolve', file => { if (app.metadataCache.initialized) callback(file) })) },
      getTags: () => { requireMetadata(); return app.metadataCache.getTags() },
      getFile: (file: string) => { requireMetadata(); return structuredClone(app.metadataCache.get(file)) },
      onChanged: (callback: (file: string) => void) => { allow('metadata.read'); plugin.register(app.metadataCache.on('changed', file => { if (app.metadataCache.initialized) callback(file) })) },
      onDeleted: (callback: (file: string) => void) => { allow('metadata.read'); plugin.register(app.metadataCache.on('deleted', file => { if (app.metadataCache.initialized) callback(file) })) },
      onResolved: (callback: () => void) => { allow('metadata.read'); plugin.register(app.metadataCache.on('resolved', () => { if (app.metadataCache.initialized) callback() })) },
    },
    vault: {
      read: (file: string) => { path('vault.read', file); return app.vault.read(file) },
      list: async (dir: string) => {
        if (dir === '' && manifest.vaultPaths?.includes('**')) allow('vault.read')
        else path('vault.read', dir)
        return (await app.vault.list(dir)).filter(entry => {
          try { checkPluginPath(entry.path, manifest.vaultPaths); return true } catch { return false }
        })
      },
      write: (file: string, content: string, expectedContentHash?: string) => {
        path('vault.write', file); return app.vault.writeText(file, content, { expectedContentHash })
      },
      remove: (file: string) => { path('vault.delete', file); return app.vault.remove(file) },
    },
    commands: { register: (command: Command) => {
      allow('ui.commands'); plugin.register(app.commands.addCommand({ ...command, id: `${manifest.id}:${command.id}` }))
    } },
    views: { register: (id: string, factory: ViewFactory) => {
      allow('ui.views'); const type = `${manifest.id}:${id}`
      app.workspace.registerView(type, factory); plugin.register(() => app.workspace.unregisterView(type))
      return type
    }, open: (id: string, title: string) => { allow('ui.views'); app.workspace.openView(`${manifest.id}:${id}`, title) } },
    editor: { register: (id: string, factory: MarkdownEditorExtensionFactory) => {
      allow('editor.extension')
      const api = app.getPluginApi<MarkdownEditorApi>('markdown-editor')
      if (!api) throw new Error('Markdown 编辑器不可用')
      plugin.register(api.registerExtension(`${manifest.id}:${id}`, factory))
    } },
    api: {
      onChanged: (callback: (id: string, available: boolean) => void) => {
        if (plugin.signal.aborted) throw new Error('插件已卸载')
        plugin.register(app.on('plugin-api-change', (id, available) => {
          if (id in (manifest.dependencies ?? {}) || id in (manifest.optionalDependencies ?? {})) callback(id, available)
        }))
      },
      provide: (api: unknown) => { if (plugin.signal.aborted) throw new Error('插件已卸载'); plugin.register(app.registerPluginApi(manifest.id, api)) },
      get: <T>(id: string): T | null => {
        if (plugin.signal.aborted) throw new Error('插件已卸载')
        if (!(id in (manifest.dependencies ?? {})) && !(id in (manifest.optionalDependencies ?? {}))) throw new Error(`未声明插件依赖：${id}`)
        return app.getPluginApi<T>(id)
      },
    },
    fetch: (url: string, init?: RequestInit) => {
      allow('network.fetch'); const parsed = new URL(url)
      if (parsed.protocol !== 'https:' || !manifest.networkOrigins?.includes(parsed.origin)) throw new Error('网络域名未授权')
      return fetch(url, { ...init, credentials: 'omit', redirect: 'error', signal: plugin.signal })
    },
    clipboard: { write: (text: string) => { allow('clipboard.write'); return navigator.clipboard.writeText(text) } },
  })
}
export type PluginContext = ReturnType<typeof createPluginContext>
