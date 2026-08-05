import type { Vault } from './vault.ts';
import { splitPath } from './vault.ts';
import type { StorageLike } from '../workspace/workspace.ts';

export interface PluginDataStore {
  readPluginData(id: string): Promise<unknown | null>;
  writePluginData(id: string, data: unknown): Promise<void>;
}

// 预加载进内存快照的配置文件名（key 'cnote:<name>' ↔ '.cnote/<name>.json'）
const CONFIG_NAMES = ['workspace', 'appearance', 'community-plugins'];
const FLUSH_DELAY = 300;
const KEY_PREFIX = 'cnote:';

// .cnote 目录里逐级 mkdir（vault.write 要求父目录已存在）
async function ensureDir(vault: Vault, dir: string): Promise<void> {
  let cur = '';
  for (const seg of splitPath(dir)) {
    cur = cur === '' ? seg : `${cur}/${seg}`;
    if (!(await vault.stat(cur))) await vault.mkdir(cur);
  }
}

function prettyOrRaw(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

// 把配置读进内存快照，同步供 StorageLike 消费，写入防抖异步刷回 .cnote/*.json。
export class VaultConfigStore implements StorageLike, PluginDataStore {
  private vault: Vault;
  private dir: string;
  private snapshot = new Map<string, string>(); // name(不含 .json) -> 原始 JSON 串
  private dirty = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private flushPromise: Promise<void> | null = null;

  constructor(vault: Vault, dir = '.cnote') {
    this.vault = vault;
    this.dir = dir;
  }

  private nameFor(key: string): string | null {
    return key.startsWith(KEY_PREFIX) ? key.slice(KEY_PREFIX.length) : null;
  }

  async ensureBaseDirs(): Promise<void> {
    await ensureDir(this.vault, this.dir);
    await ensureDir(this.vault, `${this.dir}/plugins`);
    await ensureDir(this.vault, `${this.dir}/cache`);
  }

  async ensureDefaults(): Promise<void> {
    const path = `${this.dir}/appearance.json`;
    if (!(await this.vault.stat(path))) {
      await this.vault.write(path, JSON.stringify({ theme: 'dark' }, null, 2));
    }
  }

  async load(): Promise<void> {
    for (const name of CONFIG_NAMES) {
      try {
        this.snapshot.set(name, await this.vault.read(`${this.dir}/${name}.json`));
      } catch {
        // 文件不存在：留空 → getItem 返回 null → 消费方用默认值
      }
    }
  }

  getItem(key: string): string | null {
    const name = this.nameFor(key);
    if (!name) return null;
    return this.snapshot.has(name) ? this.snapshot.get(name)! : null;
  }

  setItem(key: string, value: string): void {
    const name = this.nameFor(key);
    if (!name) return;
    this.snapshot.set(name, value);
    this.dirty.add(name);
    this.schedule();
  }

  private schedule(): void {
    if (this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, FLUSH_DELAY);
  }

  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.flushPromise) return this.flushPromise;
    this.flushPromise = this.flushDirty();
    try {
      await this.flushPromise;
    } finally {
      this.flushPromise = null;
      if (this.dirty.size > 0) this.schedule();
    }
  }

  private async flushDirty(): Promise<void> {
    for (const name of [...this.dirty]) {
      const value = this.snapshot.get(name) ?? '';
      await this.vault.write(`${this.dir}/${name}.json`, prettyOrRaw(value));
      // 只清除仍对应本次快照的项；写入期间发生的新修改留给下一轮。
      if (this.snapshot.get(name) === value) this.dirty.delete(name);
    }
  }

  async readPluginData(id: string): Promise<unknown | null> {
    try {
      return JSON.parse(await this.vault.read(`${this.dir}/plugins/${id}/data.json`));
    } catch {
      return null;
    }
  }

  async writePluginData(id: string, data: unknown): Promise<void> {
    const dir = `${this.dir}/plugins/${id}`;
    await ensureDir(this.vault, dir);
    await this.vault.write(`${dir}/data.json`, JSON.stringify(data, null, 2));
  }
}
