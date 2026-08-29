import { StateEffect, type Extension } from '@codemirror/state'
import type { App } from '../../../../App.ts'
import { Events } from '../../../../events.ts'
import type { LinkResolution } from '../../../../metadata/metadataCache.ts'
import type { WorkspaceLeaf } from '../../../../workspace/runtime.ts'
import type { MarkdownEditorContextMenuCommand } from './contextMenu.ts'

export type MarkdownEditorExtensionScope = 'main' | 'embed' | 'both'

export interface MarkdownEditorExtensionContext {
  app: App
  leaf: WorkspaceLeaf
  scope: Exclude<MarkdownEditorExtensionScope, 'both'>
  previewOnly: boolean
  sourcePath: () => string | undefined
  getViewState: () => unknown
  openFile: (path: string) => void | Promise<void>
  resolveLink: (target: string) => LinkResolution
  embedStack?: readonly string[]
}

export type MarkdownEditorExtensionFactory = (
  context: MarkdownEditorExtensionContext,
) => Extension

export interface MarkdownEditorExtensionOptions {
  order?: number
  scope?: MarkdownEditorExtensionScope
}

export interface MarkdownEditorExtensionRegistration {
  id: string
  factory: MarkdownEditorExtensionFactory
  order: number
  scope: MarkdownEditorExtensionScope
}

export interface MarkdownEditorApi {
  registerExtension(
    id: string,
    factory: MarkdownEditorExtensionFactory,
    options?: MarkdownEditorExtensionOptions,
  ): () => void
  registerContextMenuCommand(
    command: MarkdownEditorContextMenuCommand,
  ): () => void
}

/** Metadata、view state 等外部数据变化时通知已注册扩展自行刷新。 */
export const refreshMarkdownEditorExtensions = StateEffect.define<void>()

type RegistryEvents = { change: () => void }

export class MarkdownEditorExtensionRegistry extends Events<RegistryEvents> {
  private readonly registrations = new Map<
    string,
    MarkdownEditorExtensionRegistration
  >()

  registerExtension(
    id: string,
    factory: MarkdownEditorExtensionFactory,
    options: MarkdownEditorExtensionOptions = {},
  ): () => void {
    const normalizedId = id.trim()
    if (!normalizedId) throw new Error('CM6 extension id cannot be empty')
    if (this.registrations.has(normalizedId))
      throw new Error(`CM6 extension "${normalizedId}" already registered`)
    const registration: MarkdownEditorExtensionRegistration = {
      id: normalizedId,
      factory,
      order: Number.isFinite(options.order) ? (options.order ?? 0) : 0,
      scope: options.scope ?? 'both',
    }
    this.registrations.set(normalizedId, registration)
    this.trigger('change')
    return () => {
      if (this.registrations.get(normalizedId) !== registration) return
      this.registrations.delete(normalizedId)
      this.trigger('change')
    }
  }

  createExtensions(context: MarkdownEditorExtensionContext): Extension[] {
    return this.listExtensions(context.scope).map((registration) =>
      registration.factory(context),
    )
  }

  listExtensions(
    scope?: Exclude<MarkdownEditorExtensionScope, 'both'>,
  ): readonly MarkdownEditorExtensionRegistration[] {
    return [...this.registrations.values()]
      .filter(
        (registration) =>
          !scope ||
          registration.scope === 'both' ||
          registration.scope === scope,
      )
      .sort(
        (left, right) =>
          left.order - right.order || left.id.localeCompare(right.id),
      )
  }

  onChange(listener: () => void): () => void {
    return this.on('change', listener)
  }
}
