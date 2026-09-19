import type { AppStartCondition } from '../App.ts'
import type { PluginClass } from './plugins.ts'
import { validateContract } from './manifest.ts'

export interface PluginRegistrationOptions {
  /** Core plugins load first and cannot be disabled in settings. */
  core?: boolean
  /** Ascending load order within the core/optional group. */
  order?: number
  /** Omit to support every Vault startup condition. */
  conditions?: readonly AppStartCondition[]
}

interface Registration {
  plugin: PluginClass
  core: boolean
  order: number
  conditions?: readonly AppStartCondition[]
}

/** Definitions belong to one App; live instances remain owned by PluginManager. */
export class PluginRegistry {
  private readonly definitions = new Map<string, Registration>()

  register(plugin: PluginClass, options: PluginRegistrationOptions = {}): void {
    validateContract(plugin.manifest)
    const id = plugin.manifest.id
    if (!id || id.trim() !== id) throw new Error('插件 id 不能为空或包含首尾空白')
    if (this.definitions.has(id)) throw new Error(`插件 "${id}" 已注册`)
    if (options.order !== undefined && !Number.isFinite(options.order))
      throw new Error(`插件 "${id}" 的加载顺序必须是有限数值`)
    this.definitions.set(id, {
      plugin,
      core: options.core === true,
      order: options.order ?? 0,
      conditions: options.conditions ? [...options.conditions] : undefined,
    })
  }

  forCondition(condition: AppStartCondition): {
    plugins: PluginClass[]
    corePlugins: PluginClass[]
  } {
    const registrations = [...this.definitions.values()]
      .filter(entry => !entry.conditions || entry.conditions.includes(condition))
      .sort((a, b) => a.order - b.order || a.plugin.manifest.id.localeCompare(b.plugin.manifest.id))
    return {
      plugins: registrations.filter(entry => !entry.core).map(entry => entry.plugin),
      corePlugins: registrations.filter(entry => entry.core).map(entry => entry.plugin),
    }
  }
}
