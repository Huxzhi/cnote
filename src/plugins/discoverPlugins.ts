import type { App } from '../App.ts'

type PluginEntry = { default: (app: App) => void }

// Vite discovers bundled entry points; individual plugins own their registration policy.
const entries = import.meta.glob<PluginEntry>('./**/plugin.ts', { eager: true })

export function registerBundledPlugins(app: App): void {
  for (const path of Object.keys(entries).sort()) entries[path].default(app)
}
