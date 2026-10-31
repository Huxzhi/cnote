/**
 * Indexer: the serial commit pipeline that diffs scan results, parses changed
 * files, updates the link index, persists records and reports batches.
 *
 * All memory changes, persistence and event emission for a batch happen inside
 * one queue slot. Parsing may run with bounded concurrency before that slot
 * takes ownership of the state.
 * @module dsh-vault-index/indexer
 */
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs';
import type { VaultChangeBatch, VaultFileKind, VaultResolvedBatch } from './api.js';
import type { VaultConfigSnapshot } from './config.js';
import { type VaultFileError, type VaultIndexErrorInfo } from './errors.js';
import { LinkIndex } from './links.js';
import type { VaultFileRecord } from './parser/types.js';
import { type ScanDirectory, type ScanResult } from './scanner.js';
import type { VaultStore } from './store.js';
export type BatchCause = 'watch' | 'manual' | 'config' | 'retry';
export interface IndexerCounts {
    fileCount: number;
    noteCount: number;
    attachmentCount: number;
    linkCount: number;
    unresolvedLinkCount: number;
    pendingFiles: number;
}
export type IndexerPhase = 'scanning' | 'resolving' | 'updating' | 'ready';
export interface IndexerHooks {
    onPhase(phase: IndexerPhase): void;
    onStatus(): void;
    onChanged(batch: VaultChangeBatch): void;
    onResolved(batch: VaultResolvedBatch): void;
    onError(error: VaultIndexErrorInfo): void;
    onPersistence(state: 'ok' | 'degraded'): void;
    /** Current indexable directory tree, for watcher reconciliation. */
    onDirectories(directories: readonly ScanDirectory[]): void;
}
export interface IndexerLogger {
    warn(message: string): void;
}
export interface IndexerOptions {
    fs: FileSystem;
    rootPath: string;
    rootTarget: FsTarget;
    store: VaultStore;
    config: VaultConfigSnapshot;
    generation: number;
    signal: AbortSignal;
    hooks: IndexerHooks;
    logger: IndexerLogger;
}
export declare class VaultIndexer {
    private readonly fs;
    private readonly rootPath;
    private readonly rootTarget;
    private readonly store;
    private config;
    private readonly generation;
    private readonly signal;
    private readonly hooks;
    private readonly logger;
    private readonly files;
    private readonly cache;
    private readonly dirtyWrites;
    private readonly dirtyDeletes;
    private readonly directoryTargets;
    private blockedMatchers;
    private linkIndex;
    private revision;
    private queue;
    private disposed;
    private pendingFiles;
    constructor(options: IndexerOptions);
    get currentRevision(): number;
    get counts(): IndexerCounts;
    get links(): LinkIndex;
    get directories(): ScanDirectory[];
    getRecord(path: string): VaultFileRecord | undefined;
    /** Apply non-identity options (limits, excludes) for subsequent work. */
    updateConfig(config: VaultConfigSnapshot): void;
    records(): IterableIterator<VaultFileRecord>;
    /** First complete index; no `changed`/`resolved` events are emitted. */
    initialScan(result: ScanResult): Promise<void>;
    /** Re-scan the whole Vault tree. */
    refreshAll(cause: BatchCause): Promise<void>;
    /** Re-check explicit Vault paths, or a single directory subtree. */
    refreshPaths(paths: readonly string[], cause: BatchCause): Promise<void>;
    /** Re-check one directory subtree (watcher granularity). */
    refreshDirectory(directory: string, cause: BatchCause): Promise<void>;
    whenSettled(): Promise<void>;
    dispose(): Promise<void>;
    private reconcile;
    private ensureEntry;
    private parseEntry;
    private commit;
    private failScanErrors;
    private reportPersistence;
    private skeletonMetadata;
    private scanOptions;
    private updateDirectories;
    private inRemovalScope;
    private assertUsable;
    private enqueue;
}
export declare function summarizeRecord(record: VaultFileRecord): {
    path: string;
    name: string;
    extension: string;
    kind: VaultFileKind;
    size: number;
    contentHash: string | null;
    title: string;
    tags: readonly string[];
    aliasCount: number;
    linkCount: number;
    indexedAt: number;
    parseError: VaultFileError | null;
};
export type { VaultFileKind };
