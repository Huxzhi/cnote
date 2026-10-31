/**
 * Change detection for the active Vault.
 *
 * `ctx.fs.watch` observes one directory's direct children, not a recursive
 * tree. The watcher therefore watches every indexed directory while the count
 * stays within the configured limit, and otherwise degrades the *whole* index
 * to polling so no directory is silently left on a different freshness model.
 * @module dsh-vault-index/watcher
 */
export class VaultWatcher {
    options;
    watchers = new Map();
    timers = new Map();
    directories = [];
    effectiveMode = 'off';
    pollTimer = null;
    disposed = false;
    starting = Promise.resolve();
    constructor(options) {
        this.options = options;
        options.signal.addEventListener('abort', () => {
            void this.dispose();
        });
    }
    /** Reconcile watchers/poller with the latest directory list. */
    setDirectories(directories) {
        if (this.disposed)
            return Promise.resolve();
        this.directories = [...directories].sort((a, b) => a.path.localeCompare(b.path));
        this.starting = this.starting.then(() => this.applyMode());
        return this.starting;
    }
    assertMode() {
        if (this.options.mode === 'off')
            return 'off';
        if (this.options.mode === 'poll')
            return 'poll';
        if (this.options.mode === 'directories' ||
            this.options.mode === 'auto') {
            return this.directories.length <= this.options.maxDirectoryWatchers
                ? 'directories'
                : 'poll';
        }
        return 'poll';
    }
    async applyMode() {
        if (this.disposed)
            return;
        const next = this.assertMode();
        if (next === this.effectiveMode) {
            if (next === 'directories')
                await this.syncWatchers();
            return;
        }
        await this.stopAll();
        this.effectiveMode = next;
        if (next === 'directories') {
            await this.syncWatchers();
        }
        else if (next === 'poll') {
            this.pollTimer = setInterval(() => this.options.callbacks.onPoll(), this.options.pollIntervalMs);
        }
    }
    async syncWatchers() {
        if (this.disposed || this.effectiveMode !== 'directories')
            return;
        const desired = new Set(this.directories.map((directory) => directory.path));
        for (const [path, close] of this.watchers) {
            if (!desired.has(path)) {
                this.watchers.delete(path);
                await close().catch(() => undefined);
            }
        }
        for (const directory of this.directories) {
            if (this.disposed)
                return;
            if (this.watchers.has(directory.path))
                continue;
            try {
                const close = await this.options.fs.watch(directory.target, (error) => {
                    if (error) {
                        this.options.callbacks.onError({
                            code: 'VAULT_IO_ERROR',
                            message: `目录监听失败：${error.message}`,
                            path: directory.path || '/',
                        });
                        return;
                    }
                    this.schedule(directory.path);
                }, this.options.signal);
                if (this.disposed ||
                    this.effectiveMode !== 'directories' ||
                    !desired.has(directory.path)) {
                    await close().catch(() => undefined);
                    continue;
                }
                this.watchers.set(directory.path, close);
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.options.callbacks.onFallback(message);
                await this.stopAll();
                this.effectiveMode = 'poll';
                this.pollTimer = setInterval(() => this.options.callbacks.onPoll(), this.options.pollIntervalMs);
                return;
            }
        }
    }
    schedule(directory) {
        const existing = this.timers.get(directory);
        if (existing)
            clearTimeout(existing);
        this.timers.set(directory, setTimeout(() => {
            this.timers.delete(directory);
            if (this.disposed)
                return;
            this.options.callbacks.onDirectoryChanged(directory);
        }, this.options.debounceMs));
    }
    async stopAll() {
        for (const timer of this.timers.values())
            clearTimeout(timer);
        this.timers.clear();
        if (this.pollTimer) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
        }
        const closes = [...this.watchers.values()];
        this.watchers.clear();
        await Promise.all(closes.map((close) => close().catch(() => undefined)));
    }
    async dispose() {
        if (this.disposed)
            return;
        this.disposed = true;
        await this.starting.catch(() => undefined);
        await this.stopAll();
    }
}
