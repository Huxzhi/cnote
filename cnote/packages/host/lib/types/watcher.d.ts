/**
 * Change detection for the active Vault.
 *
 * `ctx.fs.watch` observes one directory's direct children, not a recursive
 * tree. The watcher therefore watches every indexed directory while the count
 * stays within the configured limit, and otherwise degrades the *whole* index
 * to polling so no directory is silently left on a different freshness model.
 * @module dsh-vault-index/watcher
 */
import type { FileSystem } from '@deepseek-ai/dsh-fs';
import type { WatchMode } from './config.js';
import type { VaultIndexErrorInfo } from './errors.js';
import type { ScanDirectory } from './scanner.js';
export interface VaultWatcherCallbacks {
    onDirectoryChanged(directory: string): void;
    onPoll(): void;
    onFallback(reason: string): void;
    onError(error: VaultIndexErrorInfo): void;
}
export interface VaultWatcherOptions {
    fs: FileSystem;
    mode: WatchMode;
    debounceMs: number;
    pollIntervalMs: number;
    maxDirectoryWatchers: number;
    signal: AbortSignal;
    callbacks: VaultWatcherCallbacks;
}
export declare class VaultWatcher {
    private readonly options;
    private readonly watchers;
    private readonly timers;
    private directories;
    private effectiveMode;
    private pollTimer;
    private disposed;
    private starting;
    constructor(options: VaultWatcherOptions);
    /** Reconcile watchers/poller with the latest directory list. */
    setDirectories(directories: readonly ScanDirectory[]): Promise<void>;
    private assertMode;
    private applyMode;
    private syncWatchers;
    private schedule;
    private stopAll;
    dispose(): Promise<void>;
}
