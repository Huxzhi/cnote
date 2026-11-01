/**
 * `ctx.vaultIndex`: the one public entry point of the plugin.
 *
 * The service owns configuration, lifecycle and public surfaces; scanning,
 * parsing, persistence and link resolution live in {@link VaultIndexer}.
 * @module dsh-vault-index/service
 */
import { Service } from '@deepseek-ai/cordis';
import type { LinkKind, LinkResolution, VaultAsset, VaultBacklink, VaultFileContent, VaultFilePage, VaultFileSnapshot, VaultIndexService, VaultIndexStatus, VaultLink, VaultMetadata, VaultQuery, VaultWriteOptions, VaultWriteResult } from './api.js';
import type { Config } from './config.js';
import type { VaultHostContext } from './context.js';
export declare class VaultIndexServiceImpl extends Service implements VaultIndexService {
    readonly apiVersion = 1;
    private readonly config;
    private readonly tracker;
    private readonly logger;
    private generation;
    private configSnapshot;
    private indexer;
    private store;
    private watcher;
    private watcherEpoch;
    private abort;
    private activePath;
    private activeTarget;
    private blockedMatchers;
    private lastDirectories;
    private watchFallback;
    private waiters;
    private configTimer;
    private configEpoch;
    private fatalError;
    private configError;
    private disposed;
    private readonly fs;
    private readonly host;
    constructor(ctx: VaultHostContext, config: Config);
    get status(): VaultIndexStatus;
    start(): Promise<void>;
    /** Called for `loader/volatile-update`; coalesces a burst of field edits. */
    onConfigUpdate(): void;
    whenReady(): Promise<void>;
    whenSettled(): Promise<void>;
    listFiles(query?: VaultQuery): VaultFilePage;
    getFile(path: string): VaultFileSnapshot | null;
    getMetadata(path: string): VaultMetadata | null;
    readFile(filePath: string): Promise<VaultFileContent>;
    /**
     * Read raw bytes for a non-text asset (image, PDF). Blocked paths and Vault
     * containment are enforced by the same resolver as text reads.
     */
    readAsset(filePath: string, maxBytes?: number): Promise<VaultAsset>;
    writeFile(filePath: string, content: string, options?: VaultWriteOptions): Promise<VaultWriteResult>;
    getOutgoingLinks(path: string): readonly VaultLink[];
    getBacklinks(path: string): readonly VaultBacklink[];
    resolveLink(target: string, from?: string, kind?: LinkKind): LinkResolution;
    getTags(): readonly string[];
    findByTag(tag: string, query?: Omit<VaultQuery, 'tag'>): VaultFilePage;
    refresh(paths?: readonly string[]): Promise<void>;
    dispose(): Promise<void>;
    private applyConfig;
    private deactivate;
    private openGeneration;
    private applyConfigError;
    private validatePath;
    private startWatcher;
    private emitReady;
    private emitChanged;
    private emitResolved;
    private emitError;
    private emitConfigChange;
    private safeEmit;
    private syncStatus;
    private revision;
    private readyIndexer;
    private resolveFileTarget;
    private metadataForContent;
    private readyRecord;
    private resolveWaiters;
    private rejectWaiters;
    private releaseGeneration;
    private reportRuntimeError;
}
export declare function deepFreeze<T>(value: T): T;
