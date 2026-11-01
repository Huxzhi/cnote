/**
 * `ctx.vaultIndex`: the one public entry point of the plugin.
 *
 * The service owns configuration, lifecycle and public surfaces; scanning,
 * parsing, persistence and link resolution live in {@link VaultIndexer}.
 * @module dsh-vault-index/service
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { Service } from '@deepseek-ai/cordis';
import { readConfig } from "./config.js";
import { VaultIndexError, describeCause, freezeErrorInfo, fsErrorCode, toErrorInfo, } from "./errors.js";
import { summarizeRecord, VaultIndexer } from "./indexer.js";
import { mimeForPath } from "./parser/files.js";
import { parseMarkdown } from "./parser/markdown.js";
import { normalizeVaultPath } from "./paths.js";
import { compileExclude, isExcludedPath, scanVault, } from "./scanner.js";
import { StatusTracker } from "./status.js";
import { openVaultStore } from "./store.js";
import { VaultWatcher } from "./watcher.js";
const WAIT_TIMEOUT_MS = 2000;
export class VaultIndexServiceImpl extends Service {
    apiVersion = 1;
    config;
    tracker = new StatusTracker();
    logger;
    generation = 0;
    configSnapshot;
    indexer = null;
    store = null;
    watcher = null;
    watcherEpoch = 0;
    abort = null;
    activePath = null;
    activeTarget = null;
    blockedMatchers = [];
    lastDirectories = [];
    watchFallback = false;
    waiters = [];
    configTimer = null;
    configEpoch = 0;
    fatalError = null;
    configError = null;
    disposed = false;
    fs;
    host;
    constructor(ctx, config) {
        super(ctx, 'vaultIndex');
        this.host = ctx;
        this.config = config;
        this.fs = ctx.fs;
        this.configSnapshot = readConfig(config);
        this.blockedMatchers = compileExclude(this.configSnapshot.blockedPaths);
        this.logger = {
            warn: (message) => ctx.logger('cnote-index').warn(message),
        };
    }
    get status() {
        return this.tracker.current;
    }
    async start() {
        const snapshot = this.configSnapshot;
        this.syncStatus({
            configuredPath: snapshot.vaultPath || null,
        });
        if (snapshot.pathError) {
            this.applyConfigError(new VaultIndexError('VAULT_PATH_INVALID', snapshot.pathError), snapshot);
            return;
        }
        if (snapshot.vaultPath === '') {
            this.syncStatus({ phase: 'unconfigured', ready: false, settled: true });
            return;
        }
        this.generation = 1;
        this.syncStatus({
            generation: this.generation,
            configuredPath: snapshot.vaultPath,
            phase: 'opening',
            ready: false,
            settled: false,
        });
        await this.openGeneration(snapshot, true);
    }
    /** Called for `loader/volatile-update`; coalesces a burst of field edits. */
    onConfigUpdate() {
        if (this.disposed || this.configTimer)
            return;
        this.configTimer = setTimeout(() => {
            this.configTimer = null;
            void this.applyConfig();
        }, 0);
    }
    whenReady() {
        if (this.disposed) {
            return Promise.reject(new VaultIndexError('VAULT_DISPOSED', 'Vault 索引已卸载'));
        }
        if (this.status.ready)
            return Promise.resolve();
        if (this.configSnapshot.pathError) {
            return Promise.reject(new VaultIndexError('VAULT_PATH_INVALID', this.configSnapshot.pathError));
        }
        const fatal = this.fatalError ?? this.configError;
        if (fatal) {
            return Promise.reject(new VaultIndexError(fatal.code, fatal.message, fatal.path));
        }
        if (this.status.phase === 'unconfigured' &&
            this.configSnapshot.vaultPath === '') {
            return Promise.reject(new VaultIndexError('VAULT_NOT_CONFIGURED', '尚未配置 Vault 路径'));
        }
        return new Promise((resolve, reject) => {
            this.waiters.push({
                generation: this.generation,
                resolve,
                reject,
            });
        });
    }
    whenSettled() {
        if (this.disposed) {
            return Promise.reject(new VaultIndexError('VAULT_DISPOSED', 'Vault 索引已卸载'));
        }
        return this.indexer?.whenSettled() ?? Promise.resolve();
    }
    listFiles(query = {}) {
        const indexer = this.readyIndexer();
        if (!indexer) {
            return emptyPage(this.generation, this.revision());
        }
        const folder = query.folder === undefined
            ? undefined
            : normalizeVaultPath(query.folder);
        if (folder === null) {
            throw new VaultIndexError('VAULT_PATH_INVALID', `无效的目录查询：${query.folder}`, query.folder);
        }
        const tag = query.tag?.trim().toLowerCase();
        const extension = query.extension?.trim().replace(/^\./, '').toLowerCase();
        const kind = query.kind;
        const items = [];
        for (const record of indexer.records()) {
            if (kind && record.kind !== kind)
                continue;
            if (extension && !record.path.toLowerCase().endsWith(`.${extension}`)) {
                continue;
            }
            if (folder && !isInFolder(record.path, folder))
                continue;
            if (tag &&
                !record.metadata.tags.some((value) => value.toLowerCase() === tag)) {
                continue;
            }
            items.push(record);
        }
        items.sort((a, b) => comparePath(a.path, b.path));
        const cursor = decodeCursor(query.cursor);
        if (cursor) {
            if (cursor.generation !== this.generation ||
                cursor.revision !== indexer.currentRevision) {
                throw new VaultIndexError('VAULT_CURSOR_STALE', '索引已更新，游标失效');
            }
        }
        const limit = clampLimit(query.limit);
        const start = cursor
            ? items.findIndex((record) => record.path > cursor.last)
            : 0;
        const offset = start < 0 ? items.length : start;
        const page = items.slice(offset, offset + limit);
        const hasMore = offset + page.length < items.length;
        const last = page[page.length - 1]?.path;
        return Object.freeze({
            generation: this.generation,
            revision: indexer.currentRevision,
            total: items.length,
            items: Object.freeze(page.map(freezeSummary)),
            nextCursor: hasMore && last
                ? encodeCursor({
                    generation: this.generation,
                    revision: indexer.currentRevision,
                    last,
                })
                : null,
        });
    }
    getFile(path) {
        const record = this.readyRecord(path);
        if (!record)
            return null;
        const indexer = this.indexer;
        const snapshot = {
            ...freezeSummary(record),
            metadata: freezeMetadata(record.metadata),
            outgoing: Object.freeze((indexer?.links.getOutgoing(record.path) ?? []).map((link) => Object.freeze({ ...link }))),
        };
        return Object.freeze(snapshot);
    }
    getMetadata(path) {
        const record = this.readyRecord(path);
        return record ? freezeMetadata(record.metadata) : null;
    }
    async readFile(filePath) {
        const { normalized, target, info } = await this.resolveFileTarget(filePath);
        if (!info || info.type !== 'file') {
            throw new VaultIndexError('VAULT_NOT_FOUND', `文件不存在：${normalized}`, normalized);
        }
        const maxBytes = this.configSnapshot.maxNoteBytes;
        if (info.size !== undefined && info.size > maxBytes) {
            throw new VaultIndexError('VAULT_LIMIT_EXCEEDED', `文件超过 ${maxBytes} 字节上限`, normalized);
        }
        let content;
        try {
            content = await this.fs.readText(target, this.abort?.signal);
        }
        catch (error) {
            throw fileOperationError(error, normalized, 'VAULT_UNSUPPORTED_FILE');
        }
        const record = this.indexer?.getRecord(normalized);
        const metadata = record
            ? freezeMetadata(record.metadata)
            : this.metadataForContent(normalized, content);
        const links = this.indexer?.links;
        return Object.freeze({
            path: normalized,
            version: String(info.version),
            size: info.size ?? Buffer.byteLength(content, 'utf8'),
            contentHash: sha256(content),
            content,
            metadata,
            outgoing: Object.freeze((links?.getOutgoing(normalized) ?? []).map((link) => Object.freeze({ ...link }))),
            backlinks: freezeBacklinks(links?.getBacklinks(normalized) ?? []),
        });
    }
    /**
     * Read raw bytes for a non-text asset (image, PDF). Blocked paths and Vault
     * containment are enforced by the same resolver as text reads.
     */
    async readAsset(filePath, maxBytes = 64 * 1024 * 1024) {
        const { normalized, target, info } = await this.resolveFileTarget(filePath);
        if (!info || info.type !== 'file') {
            throw new VaultIndexError('VAULT_NOT_FOUND', `文件不存在：${normalized}`, normalized);
        }
        if (info.size !== undefined && info.size > maxBytes) {
            throw new VaultIndexError('VAULT_LIMIT_EXCEEDED', `资源超过 ${maxBytes} 字节上限`, normalized);
        }
        const bytes = await this.fs.readBytes(target, this.abort?.signal, maxBytes);
        return {
            path: normalized,
            version: String(info.version),
            size: bytes.byteLength,
            mime: mimeForPath(normalized),
            bytes,
        };
    }
    async writeFile(filePath, content, options = {}) {
        if (typeof content !== 'string') {
            throw new VaultIndexError('VAULT_IO_ERROR', '写入内容必须是字符串');
        }
        const maxBytes = this.configSnapshot.maxNoteBytes;
        const size = Buffer.byteLength(content, 'utf8');
        if (size > maxBytes) {
            throw new VaultIndexError('VAULT_LIMIT_EXCEEDED', `写入内容超过 ${maxBytes} 字节上限`);
        }
        const { normalized, target, info } = await this.resolveFileTarget(filePath);
        if (info && info.type !== 'file') {
            throw new VaultIndexError('VAULT_UNSUPPORTED_FILE', `目标不是普通文件：${normalized}`, normalized);
        }
        if (info && options.create) {
            throw new VaultIndexError('VAULT_ALREADY_EXISTS', `文件已存在：${normalized}`, normalized);
        }
        if (info) {
            if (options.expectedVersion === undefined) {
                throw new VaultIndexError('VAULT_VERSION_CONFLICT', '覆盖已有文件需要 expectedVersion', normalized);
            }
            if (String(info.version) !== options.expectedVersion) {
                throw new VaultIndexError('VAULT_VERSION_CONFLICT', '文件在读取后已被修改，请重新加载', normalized);
            }
        }
        else if (!options.create) {
            throw new VaultIndexError('VAULT_NOT_FOUND', `文件不存在：${normalized}`, normalized);
        }
        let outcome;
        try {
            outcome = await this.fs.writeText(target, content, info
                ? { kind: 'replaceIfVersion', version: info.version }
                : { kind: 'createIfAbsent' }, this.abort?.signal);
        }
        catch (error) {
            throw fileOperationError(error, normalized, 'VAULT_IO_ERROR');
        }
        let indexed = false;
        let warning;
        const excluded = isExcludedPath(normalized, compileExclude(this.configSnapshot.exclude));
        if (!excluded) {
            try {
                await this.indexer?.refreshPaths([normalized], 'manual');
                indexed = !!this.indexer?.getRecord(normalized);
            }
            catch (error) {
                warning = describeCause(error);
                this.logger.warn(`write committed but index refresh failed for ${normalized}: ${warning}`);
            }
        }
        return Object.freeze({
            path: normalized,
            version: String(outcome.version),
            size,
            contentHash: sha256(content),
            created: outcome.operation === 'create',
            indexed,
            ...(warning === undefined ? {} : { warning }),
        });
    }
    getOutgoingLinks(path) {
        const indexer = this.readyIndexer();
        const record = this.readyRecord(path);
        if (!indexer || !record)
            return Object.freeze([]);
        return Object.freeze(indexer.links
            .getOutgoing(record.path)
            .map((link) => Object.freeze({ ...link })));
    }
    getBacklinks(path) {
        const indexer = this.readyIndexer();
        const record = this.readyRecord(path);
        if (!indexer || !record)
            return Object.freeze([]);
        return freezeBacklinks(indexer.links.getBacklinks(record.path));
    }
    resolveLink(target, from, kind = 'wiki') {
        const indexer = this.readyIndexer();
        if (!indexer)
            return { kind: 'missing' };
        const source = from === undefined ? undefined : normalizeVaultPath(from);
        if (source === null)
            return { kind: 'missing' };
        return indexer.links.resolve(target, source ?? undefined, kind);
    }
    getTags() {
        const indexer = this.readyIndexer();
        if (!indexer)
            return Object.freeze([]);
        return Object.freeze(indexer.links.getTags());
    }
    findByTag(tag, query = {}) {
        return this.listFiles({ ...query, tag });
    }
    async refresh(paths) {
        if (this.disposed) {
            throw new VaultIndexError('VAULT_DISPOSED', 'Vault 索引已卸载');
        }
        const indexer = this.indexer;
        if (!indexer) {
            throw new VaultIndexError('VAULT_NOT_CONFIGURED', '尚未配置 Vault 路径');
        }
        if (paths === undefined)
            await indexer.refreshAll('manual');
        else
            await indexer.refreshPaths(paths, 'manual');
        this.syncStatus();
    }
    async dispose() {
        if (this.disposed)
            return;
        this.disposed = true;
        if (this.configTimer) {
            clearTimeout(this.configTimer);
            this.configTimer = null;
        }
        this.rejectWaiters(new VaultIndexError('VAULT_DISPOSED', 'Vault 索引已卸载'));
        await this.releaseGeneration();
        this.activePath = null;
        this.activeTarget = null;
        this.syncStatus({
            phase: 'disposed',
            ready: false,
            settled: true,
            activePath: null,
        });
    }
    // ── Configuration / generation ────────────────────────────────────────────
    async applyConfig() {
        if (this.disposed)
            return;
        const snapshot = readConfig(this.config);
        const previous = this.configSnapshot;
        this.configSnapshot = snapshot;
        this.blockedMatchers = compileExclude(snapshot.blockedPaths);
        this.configEpoch++;
        if (snapshot.pathError) {
            this.applyConfigError(new VaultIndexError('VAULT_PATH_INVALID', snapshot.pathError), snapshot);
            return;
        }
        if (snapshot.vaultPath === '') {
            await this.deactivate();
            return;
        }
        const samePath = this.activePath !== null &&
            this.indexer !== null &&
            this.status.ready &&
            sameFsPath(snapshot.vaultPath, this.activePath);
        if (!samePath) {
            await this.openGeneration(snapshot);
            return;
        }
        // Same Vault: no generation switch. Reconcile only what changed.
        this.configError = null;
        this.fatalError = null;
        this.syncStatus({
            configuredPath: snapshot.vaultPath,
            configError: null,
        });
        this.emitConfigChange(null);
        const indexer = this.indexer;
        if (indexer) {
            indexer.updateConfig(snapshot);
            if (!sameStrings(previous.exclude, snapshot.exclude) ||
                !sameStrings(previous.blockedPaths, snapshot.blockedPaths)) {
                void indexer.refreshAll('config').catch((error) => {
                    this.reportRuntimeError(error);
                });
            }
            if (previous.watchMode !== snapshot.watchMode ||
                previous.debounceMs !== snapshot.debounceMs ||
                previous.pollIntervalMs !== snapshot.pollIntervalMs ||
                previous.maxDirectoryWatchers !== snapshot.maxDirectoryWatchers) {
                void this.startWatcher(this.lastDirectories);
            }
        }
    }
    async deactivate() {
        this.syncStatus({
            configuredPath: null,
            revision: 0,
            phase: 'unconfigured',
            ready: false,
            settled: true,
            activePath: null,
            lastError: null,
            configError: null,
            fileCount: 0,
            noteCount: 0,
            attachmentCount: 0,
            linkCount: 0,
            unresolvedLinkCount: 0,
            pendingFiles: 0,
        });
        this.rejectWaiters(new VaultIndexError('VAULT_NOT_CONFIGURED', 'Vault 路径已清空'));
        this.activePath = null;
        this.activeTarget = null;
        this.lastDirectories = [];
        this.abort?.abort();
        await this.releaseGeneration();
        this.generation++;
        this.syncStatus({ generation: this.generation });
        this.emitConfigChange(null);
    }
    async openGeneration(snapshot, reuseGeneration = false) {
        const epoch = ++this.configEpoch;
        let validated;
        try {
            validated = await this.validatePath(snapshot.vaultPath);
        }
        catch (error) {
            if (epoch !== this.configEpoch || this.disposed)
                return;
            this.applyConfigError(error, snapshot);
            return;
        }
        if (epoch !== this.configEpoch || this.disposed)
            return;
        const generation = reuseGeneration ? this.generation : ++this.generation;
        this.configSnapshot = snapshot;
        this.configError = null;
        this.fatalError = null;
        this.watchFallback = false;
        this.activePath = validated.path;
        this.activeTarget = validated.target;
        this.blockedMatchers = compileExclude(snapshot.blockedPaths);
        this.syncStatus({
            generation,
            revision: 0,
            configuredPath: snapshot.vaultPath,
            activePath: validated.path,
            phase: 'opening',
            ready: false,
            settled: false,
            lastError: null,
            configError: null,
            persistence: 'ok',
            fileCount: 0,
            noteCount: 0,
            attachmentCount: 0,
            linkCount: 0,
            unresolvedLinkCount: 0,
            pendingFiles: 0,
        });
        if (!reuseGeneration) {
            this.rejectWaiters(new VaultIndexError('VAULT_SUPERSEDED', 'Vault 索引已切换到新的 generation'), generation - 1);
        }
        this.emitConfigChange(null);
        await this.releaseGeneration();
        if (generation !== this.generation || this.disposed)
            return;
        this.activePath = validated.path;
        const abort = new AbortController();
        this.abort = abort;
        let store;
        try {
            store = await openVaultStore(this.host.storageDomain, validated.path);
        }
        catch (error) {
            if (generation !== this.generation || this.disposed)
                return;
            const info = toErrorInfo(error, 'VAULT_STORAGE_FAILED');
            this.fatalError = info;
            this.syncStatus({
                phase: 'error',
                ready: false,
                settled: true,
                persistence: 'unavailable',
                lastError: info,
            });
            this.rejectWaiters(error);
            this.emitError(info);
            return;
        }
        if (generation !== this.generation || this.disposed) {
            await store.close().catch(() => undefined);
            return;
        }
        this.store = store;
        const indexer = new VaultIndexer({
            fs: this.fs,
            rootPath: validated.path,
            rootTarget: validated.target,
            store,
            config: snapshot,
            generation,
            signal: abort.signal,
            logger: this.logger,
            hooks: {
                onPhase: (phase) => {
                    if (generation !== this.generation)
                        return;
                    this.syncStatus(phase === 'ready'
                        ? {
                            phase: 'ready',
                            settled: true,
                            lastSettledAt: Date.now(),
                        }
                        : { phase, settled: false });
                },
                onStatus: () => {
                    if (generation !== this.generation)
                        return;
                    this.syncStatus();
                },
                onChanged: (batch) => {
                    if (generation !== this.generation)
                        return;
                    this.syncStatus();
                    // `ready` is the first usable snapshot; never leak queued work ahead
                    // of it (for example a manual refresh requested during opening).
                    if (this.status.ready)
                        this.emitChanged(batch);
                },
                onResolved: (batch) => {
                    if (generation !== this.generation)
                        return;
                    if (this.status.ready)
                        this.emitResolved(batch);
                },
                onError: (info) => {
                    if (generation !== this.generation)
                        return;
                    this.syncStatus({ lastError: info });
                    this.emitError(info);
                },
                onPersistence: (state) => {
                    if (generation !== this.generation)
                        return;
                    this.syncStatus({ persistence: state });
                },
                onDirectories: (directories) => {
                    if (generation !== this.generation)
                        return;
                    this.lastDirectories = [...directories];
                    void this.watcher?.setDirectories(directories);
                },
            },
        });
        this.indexer = indexer;
        this.syncStatus({ persistence: 'ok' });
        try {
            this.syncStatus({ phase: 'scanning', settled: false });
            const result = await scanVault(this.fs, validated.target, {
                exclude: snapshot.exclude,
                blocked: snapshot.blockedPaths,
                maxFiles: snapshot.maxFiles,
            }, abort.signal);
            if (generation !== this.generation || this.disposed)
                return;
            this.lastDirectories = result.directories;
            this.syncStatus({ phase: 'resolving' });
            await indexer.initialScan(result);
            if (generation !== this.generation || this.disposed)
                return;
            const now = Date.now();
            this.syncStatus({
                phase: 'ready',
                ready: true,
                settled: true,
                lastReadyAt: now,
                lastSettledAt: now,
                lastError: null,
                configError: null,
            });
            this.resolveWaiters();
            this.emitReady(this.status);
            await this.startWatcher(result.directories);
        }
        catch (error) {
            if (generation !== this.generation || this.disposed)
                return;
            if (error instanceof VaultIndexError &&
                (error.code === 'VAULT_SCAN_ABORTED' ||
                    error.code === 'VAULT_SUPERSEDED')) {
                return;
            }
            const info = toErrorInfo(error);
            this.fatalError = info;
            this.syncStatus({
                phase: 'error',
                ready: false,
                settled: true,
                lastError: info,
            });
            this.rejectWaiters(error);
            this.emitError(info);
        }
    }
    applyConfigError(error, snapshot) {
        const info = toErrorInfo(error, error instanceof VaultIndexError ? undefined : 'VAULT_PATH_INVALID');
        this.configError = info;
        if (this.indexer) {
            // Keep serving the healthy generation; only surface the config error.
            this.syncStatus({
                configuredPath: snapshot.vaultPath || null,
                configError: info,
            });
        }
        else {
            this.fatalError = info;
            this.syncStatus({
                configuredPath: snapshot.vaultPath || null,
                phase: 'error',
                ready: false,
                settled: true,
                configError: info,
                lastError: null,
            });
            this.rejectWaiters(error);
        }
        this.emitConfigChange(info);
    }
    async validatePath(vaultPath) {
        const controller = new AbortController();
        try {
            const info = await this.fs.lstat(vaultPath, undefined, controller.signal);
            if (!info) {
                throw new VaultIndexError('VAULT_NOT_FOUND', `Vault 路径不存在：${vaultPath}`);
            }
            if (info.type === 'symlink') {
                const target = await this.fs.resolve(vaultPath, {
                    signal: controller.signal,
                });
                const resolved = await this.fs.stat(target, controller.signal);
                if (!resolved) {
                    throw new VaultIndexError('VAULT_NOT_FOUND', `Vault 符号链接目标不存在：${vaultPath}`);
                }
                if (resolved.type !== 'directory') {
                    throw new VaultIndexError('VAULT_NOT_DIRECTORY', `Vault 路径不是目录：${vaultPath}`);
                }
                await this.fs.listDir(target, controller.signal);
                return { path: vaultPath, target };
            }
            if (info.type !== 'directory') {
                throw new VaultIndexError('VAULT_NOT_DIRECTORY', `Vault 路径不是目录：${vaultPath}`);
            }
            const target = await this.fs.resolve(vaultPath, {
                signal: controller.signal,
            });
            await this.fs.listDir(target, controller.signal);
            return { path: vaultPath, target };
        }
        catch (error) {
            if (error instanceof VaultIndexError)
                throw error;
            throw pathError(error, vaultPath);
        }
    }
    // ── Watcher ───────────────────────────────────────────────────────────────
    async startWatcher(directories) {
        if (this.disposed || !this.indexer || !this.abort)
            return;
        const token = ++this.watcherEpoch;
        await this.watcher?.dispose();
        if (this.disposed || token !== this.watcherEpoch)
            return;
        const generation = this.generation;
        const mode = this.watchFallback ? 'poll' : this.configSnapshot.watchMode;
        const watcher = new VaultWatcher({
            fs: this.fs,
            mode,
            debounceMs: this.configSnapshot.debounceMs,
            pollIntervalMs: this.configSnapshot.pollIntervalMs,
            maxDirectoryWatchers: this.configSnapshot.maxDirectoryWatchers,
            signal: this.abort.signal,
            callbacks: {
                onDirectoryChanged: (directory) => {
                    if (generation !== this.generation)
                        return;
                    void this.indexer
                        ?.refreshDirectory(directory, 'watch')
                        .catch((error) => this.reportRuntimeError(error));
                },
                onPoll: () => {
                    if (generation !== this.generation)
                        return;
                    void this.indexer
                        ?.refreshAll('watch')
                        .catch((error) => this.reportRuntimeError(error));
                },
                onFallback: (reason) => {
                    if (generation !== this.generation)
                        return;
                    this.watchFallback = true;
                    this.logger.warn(`directory watch unavailable: ${reason}`);
                    this.emitError({
                        code: 'VAULT_IO_ERROR',
                        message: '目录监听不可用，已降级为轮询',
                    });
                    void this.startWatcher(this.lastDirectories);
                },
                onError: (error) => {
                    if (generation !== this.generation)
                        return;
                    this.syncStatus({ lastError: error });
                    this.emitError(error);
                },
            },
        });
        this.watcher = watcher;
        await watcher.setDirectories(directories);
        if (token !== this.watcherEpoch || this.watcher !== watcher) {
            await watcher.dispose();
        }
    }
    // ── Public event emission ─────────────────────────────────────────────────
    emitReady(status) {
        this.safeEmit('vault-index/ready', status);
    }
    emitChanged(batch) {
        this.safeEmit('vault-index/changed', batch);
    }
    emitResolved(batch) {
        this.safeEmit('vault-index/resolved', batch);
    }
    emitError(error) {
        this.safeEmit('vault-index/error', freezeErrorInfo(error));
    }
    emitConfigChange(error) {
        const change = Object.freeze({
            apiVersion: 1,
            generation: this.generation,
            configuredPath: this.configSnapshot.vaultPath || null,
            activePath: this.activePath,
            error: freezeErrorInfo(error),
        });
        this.safeEmit('vault-index/config-changed', change);
    }
    safeEmit(name, payload) {
        try {
            const emit = this.host.emit;
            emit.call(this.host, name, payload);
        }
        catch (error) {
            this.logger.warn(`event listener failed (${name}): ${describeCause(error)}`);
        }
    }
    // ── Status / lifecycle helpers ────────────────────────────────────────────
    syncStatus(patch = {}) {
        const counts = this.indexer?.counts;
        this.tracker.update({
            generation: this.generation,
            revision: this.indexer?.currentRevision ?? this.tracker.current.revision,
            ...(counts ?? {}),
            ...patch,
        });
    }
    revision() {
        return this.indexer?.currentRevision ?? this.tracker.current.revision;
    }
    readyIndexer() {
        return this.status.ready ? this.indexer : null;
    }
    async resolveFileTarget(filePath) {
        if (this.disposed) {
            throw new VaultIndexError('VAULT_DISPOSED', 'Vault 索引已卸载');
        }
        if (!this.status.ready ||
            !this.indexer ||
            this.activePath === null ||
            this.activeTarget === null) {
            throw new VaultIndexError('VAULT_NOT_READY', 'Vault 索引尚未就绪');
        }
        const normalized = normalizeVaultPath(filePath);
        if (normalized === null || normalized === '') {
            throw new VaultIndexError('VAULT_PATH_INVALID', `无效的 Vault 相对路径：${filePath}`, filePath);
        }
        if (isExcludedPath(normalized, this.blockedMatchers)) {
            throw new VaultIndexError('VAULT_PATH_BLOCKED', `路径已被屏蔽：${normalized}`, normalized);
        }
        const absolute = path.join(this.activePath, ...normalized.split('/'));
        const target = await this.fs.resolve(absolute, {
            signal: this.abort?.signal,
        });
        if (!this.fs.contains(this.activeTarget, target)) {
            throw new VaultIndexError('VAULT_PATH_INVALID', `路径不在 Vault 内：${normalized}`, normalized);
        }
        const info = await this.fs.stat(target, this.abort?.signal);
        return { normalized, target, info };
    }
    metadataForContent(filePath, content) {
        const name = filePath.slice(filePath.lastIndexOf('/') + 1);
        if (filePath.toLowerCase().endsWith('.md') || filePath.toLowerCase().endsWith('.markdown')) {
            const note = parseMarkdown(content, filePath);
            return freezeMetadata({
                title: note.title,
                aliases: note.aliases,
                tags: note.tags,
                frontmatter: note.frontmatter,
                headings: note.headings,
                attachment: null,
            });
        }
        return freezeMetadata({
            title: name,
            aliases: [],
            tags: [],
            frontmatter: {},
            headings: [],
            attachment: { mime: mimeForPath(filePath) },
        });
    }
    readyRecord(path) {
        const indexer = this.readyIndexer();
        if (!indexer)
            return null;
        const normalized = normalizeVaultPath(path);
        if (normalized === null || normalized === '')
            return null;
        return indexer.getRecord(normalized) ?? null;
    }
    resolveWaiters() {
        const waiters = this.waiters;
        this.waiters = [];
        for (const waiter of waiters)
            waiter.resolve();
    }
    rejectWaiters(error, generation) {
        const waiters = this.waiters;
        this.waiters = [];
        for (const waiter of waiters) {
            if (generation !== undefined && waiter.generation !== generation) {
                this.waiters.push(waiter);
                continue;
            }
            waiter.reject(error);
        }
    }
    async releaseGeneration() {
        const watcher = this.watcher;
        const indexer = this.indexer;
        const store = this.store;
        this.watcher = null;
        this.indexer = null;
        this.store = null;
        this.abort?.abort();
        this.abort = null;
        await watcher?.dispose().catch(() => undefined);
        if (indexer) {
            await Promise.race([
                indexer.dispose(),
                delay(WAIT_TIMEOUT_MS),
            ]).catch(() => undefined);
        }
        await store?.close().catch((error) => {
            this.logger.warn(`storage close failed: ${describeCause(error)}`);
        });
    }
    reportRuntimeError(error) {
        if (this.disposed)
            return;
        if (error instanceof VaultIndexError &&
            (error.code === 'VAULT_SCAN_ABORTED' ||
                error.code === 'VAULT_SUPERSEDED' ||
                error.code === 'VAULT_DISPOSED')) {
            return;
        }
        const info = toErrorInfo(error);
        this.logger.warn(`index refresh failed: ${info.message}`);
        this.syncStatus({ lastError: info });
        this.emitError(info);
    }
}
// ── Helpers ──────────────────────────────────────────────────────────────────
function emptyPage(generation, revision) {
    return Object.freeze({
        generation,
        revision,
        total: 0,
        items: Object.freeze([]),
        nextCursor: null,
    });
}
function encodeCursor(payload) {
    return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}
function decodeCursor(value) {
    if (!value)
        return null;
    try {
        const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
        if (parsed === null ||
            typeof parsed !== 'object' ||
            typeof parsed.generation !== 'number' ||
            typeof parsed.revision !== 'number' ||
            typeof parsed.last !== 'string') {
            throw new Error('bad cursor');
        }
        return parsed;
    }
    catch {
        throw new VaultIndexError('VAULT_CURSOR_STALE', '无效的分页游标');
    }
}
function clampLimit(value) {
    if (typeof value !== 'number' || !Number.isFinite(value))
        return 200;
    return Math.min(1000, Math.max(1, Math.trunc(value)));
}
function isInFolder(path, folder) {
    return path === folder || path.startsWith(`${folder}/`);
}
function comparePath(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}
function freezeSummary(record) {
    const summary = summarizeRecord(record);
    return Object.freeze({
        ...summary,
        tags: Object.freeze([...summary.tags]),
        parseError: freezeErrorInfo(summary.parseError),
    });
}
function freezeMetadata(metadata) {
    return deepFreeze({
        ...metadata,
        aliases: [...metadata.aliases],
        tags: [...metadata.tags],
        headings: metadata.headings.map((heading) => ({ ...heading })),
        attachment: metadata.attachment ? { ...metadata.attachment } : null,
        frontmatter: { ...metadata.frontmatter },
    });
}
function freezeBacklinks(backlinks) {
    return Object.freeze(backlinks.map((backlink) => Object.freeze({
        source: backlink.source,
        links: Object.freeze(backlink.links.map((link) => Object.freeze({ ...link }))),
    })));
}
export function deepFreeze(value) {
    if (value === null || typeof value !== 'object')
        return value;
    if (Object.isFrozen(value))
        return value;
    Object.freeze(value);
    for (const key of Object.keys(value)) {
        deepFreeze(value[key]);
    }
    return value;
}
function pathError(error, vaultPath) {
    switch (fsErrorCode(error)) {
        case 'VAULT_NOT_FOUND':
            return new VaultIndexError('VAULT_NOT_FOUND', `Vault 路径不存在：${vaultPath}`, undefined, { cause: error });
        case 'VAULT_NOT_DIRECTORY':
            return new VaultIndexError('VAULT_NOT_DIRECTORY', `Vault 路径不是目录：${vaultPath}`, undefined, { cause: error });
        case 'VAULT_PERMISSION_DENIED':
            return new VaultIndexError('VAULT_PERMISSION_DENIED', `没有读取 Vault 的权限：${vaultPath}`, undefined, { cause: error });
        default:
            return new VaultIndexError('VAULT_IO_ERROR', `无法读取 Vault：${describeCause(error)}`, undefined, { cause: error });
    }
}
function sha256(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}
function fileOperationError(error, filePath, fallback) {
    const code = fsErrorCode(error);
    return new VaultIndexError(code === 'VAULT_IO_ERROR' ? fallback : code, describeCause(error), filePath, { cause: error });
}
function sameFsPath(a, b) {
    return process.platform === 'win32'
        ? a.toLowerCase() === b.toLowerCase()
        : a === b;
}
function sameStrings(a, b) {
    return a.length === b.length && a.every((value, index) => value === b[index]);
}
function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms).unref());
}
