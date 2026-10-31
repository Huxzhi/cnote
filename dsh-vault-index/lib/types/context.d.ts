/**
 * Minimal structural view of the Cordis host context used by this plugin.
 *
 * The published Cordis declarations under NodeNext do not merge their own
 * `Context` method augmentations into the package-root re-export, so the
 * plugin describes the members it actually uses. At runtime these are the
 * ordinary Cordis methods; the cast in the service constructor is the only
 * place that needs the class type.
 * @module dsh-vault-index/context
 */
import type { FileSystem } from '@deepseek-ai/dsh-fs';
import type { DomainFacility } from '@deepseek-ai/dsh-storage-domain';
export interface VaultHostLogger {
    warn(format: unknown, ...params: unknown[]): void;
    info?(format: unknown, ...params: unknown[]): void;
}
export interface VaultHostContext {
    readonly fs: FileSystem;
    readonly storageDomain: DomainFacility;
    logger(name?: string): VaultHostLogger;
    on(name: string, listener: (...args: any[]) => void): () => boolean;
    effect(execute: () => (() => void | Promise<void>) | Iterable<() => void | Promise<void>>, label?: string): unknown;
    emit(name: string, ...args: any[]): void;
    get(name: string): any;
    inject(deps: string[], callback: (ctx: VaultHostContext) => unknown): unknown;
}
