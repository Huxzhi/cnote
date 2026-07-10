import { Events } from '../events.ts';

// =====================================================================
// Vault — 文件存储抽象。路径为相对 vault 根的 POSIX 风格字符串，'' 表示根。
// 接口全异步、list 只列一层（惰性契约：将来的 WebDAV 后端不需要全量遍历）。
// =====================================================================

export interface VaultEntry {
  name: string;
  path: string;
  kind: 'file' | 'folder';
}

export interface FileStat {
  kind: 'file' | 'folder';
  mtime: number;
  size: number;
}

export interface VaultCapabilities {
  watch: boolean;
}

export type VaultEvents = {
  /** 文件或文件夹创建 */
  create: (path: string) => void;
  /** 已存在文件的内容写入 */
  modify: (path: string) => void;
  delete: (path: string) => void;
  rename: (oldPath: string, newPath: string) => void;
};

export interface Vault {
  readonly capabilities: VaultCapabilities;
  /** 订阅文件事件；操作成功后触发。返回退订函数 */
  on<K extends keyof VaultEvents>(name: K, listener: VaultEvents[K]): () => void;
  /** 只列一层；文件夹在前、文件在后，各自按名称排序 */
  list(dirPath: string): Promise<VaultEntry[]>;
  /** 文件不存在时 reject */
  read(path: string): Promise<string>;
  /** 文件不存在时 reject；用于图片等二进制预览 */
  readBinary(path: string): Promise<Uint8Array>;
  /** 文件不存在则创建（父目录必须已存在） */
  write(path: string, content: string): Promise<void>;
  /** 不存在返回 null */
  stat(path: string): Promise<FileStat | null>;
  /** 父目录必须已存在；重名 reject */
  mkdir(path: string): Promise<void>;
  /** 文件与文件夹皆可；目标已存在时 reject */
  rename(oldPath: string, newPath: string): Promise<void>;
  /** 文件或文件夹（递归） */
  remove(path: string): Promise<void>;
}

// ---- 路径工具 ----

export function isValidName(name: string): boolean {
  return name.length > 0 && name !== '.' && name !== '..' && !name.includes('/');
}

export function joinPath(dir: string, name: string): string {
  return dir === '' ? name : `${dir}/${name}`;
}

export function dirname(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
}

export function basename(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? path : path.slice(i + 1);
}

export function splitPath(path: string): string[] {
  return path === '' ? [] : path.split('/');
}

// ---- MemoryVault：语义参考实现（Node 测试 / 无头 E2E / 演示） ----

export class MemoryVault extends Events<VaultEvents> implements Vault {
  readonly capabilities: VaultCapabilities = { watch: false };
  private folders = new Set<string>(['']);
  private files = new Map<string, { content: string; mtime: number }>();

  constructor(seed?: Record<string, string>) {
    super();
    if (!seed) return;
    for (const [path, content] of Object.entries(seed)) {
      let dir = dirname(path);
      const missing: string[] = [];
      while (dir !== '' && !this.folders.has(dir)) {
        missing.unshift(dir);
        dir = dirname(dir);
      }
      for (const d of missing) this.folders.add(d);
      this.files.set(path, { content, mtime: Date.now() });
    }
  }

  async list(dirPath: string): Promise<VaultEntry[]> {
    if (!this.folders.has(dirPath)) throw new Error(`目录不存在: "${dirPath}"`);
    const folders: VaultEntry[] = [];
    const files: VaultEntry[] = [];
    for (const f of this.folders) {
      if (f !== '' && dirname(f) === dirPath) {
        folders.push({ name: basename(f), path: f, kind: 'folder' });
      }
    }
    for (const p of this.files.keys()) {
      if (dirname(p) === dirPath) {
        files.push({ name: basename(p), path: p, kind: 'file' });
      }
    }
    const byName = (a: VaultEntry, b: VaultEntry) => a.name.localeCompare(b.name);
    folders.sort(byName);
    files.sort(byName);
    return [...folders, ...files];
  }

  async read(path: string): Promise<string> {
    const file = this.files.get(path);
    if (!file) throw new Error(`文件不存在: "${path}"`);
    return file.content;
  }

  async readBinary(path: string): Promise<Uint8Array> {
    return new TextEncoder().encode(await this.read(path));
  }

  async write(path: string, content: string): Promise<void> {
    if (!isValidName(basename(path))) throw new Error(`非法名称: "${basename(path)}"`);
    if (!this.folders.has(dirname(path))) throw new Error(`父目录不存在: "${dirname(path)}"`);
    if (this.folders.has(path)) throw new Error(`已存在同名文件夹: "${path}"`);
    const existed = this.files.has(path);
    this.files.set(path, { content, mtime: Date.now() });
    this.trigger(existed ? 'modify' : 'create', path);
  }

  async stat(path: string): Promise<FileStat | null> {
    if (this.folders.has(path)) return { kind: 'folder', mtime: 0, size: 0 };
    const file = this.files.get(path);
    if (!file) return null;
    return { kind: 'file', mtime: file.mtime, size: file.content.length };
  }

  async mkdir(path: string): Promise<void> {
    if (!isValidName(basename(path))) throw new Error(`非法名称: "${basename(path)}"`);
    if (!this.folders.has(dirname(path))) throw new Error(`父目录不存在: "${dirname(path)}"`);
    if (this.folders.has(path) || this.files.has(path)) throw new Error(`已存在: "${path}"`);
    this.folders.add(path);
    this.trigger('create', path);
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    if (!isValidName(basename(newPath))) throw new Error(`非法名称: "${basename(newPath)}"`);
    if (this.folders.has(newPath) || this.files.has(newPath)) throw new Error(`目标已存在: "${newPath}"`);
    if (!this.folders.has(dirname(newPath))) throw new Error(`父目录不存在: "${dirname(newPath)}"`);
    const file = this.files.get(oldPath);
    if (file) {
      this.files.delete(oldPath);
      this.files.set(newPath, { ...file, mtime: Date.now() });
      this.trigger('rename', oldPath, newPath);
      return;
    }
    if (this.folders.has(oldPath)) {
      const prefix = `${oldPath}/`;
      for (const f of [...this.folders]) {
        if (f === oldPath || f.startsWith(prefix)) {
          this.folders.delete(f);
          this.folders.add(newPath + f.slice(oldPath.length));
        }
      }
      for (const p of [...this.files.keys()]) {
        if (p.startsWith(prefix)) {
          const v = this.files.get(p)!;
          this.files.delete(p);
          this.files.set(newPath + p.slice(oldPath.length), v);
        }
      }
      this.trigger('rename', oldPath, newPath);
      return;
    }
    throw new Error(`源不存在: "${oldPath}"`);
  }

  async remove(path: string): Promise<void> {
    if (path === '') throw new Error('不能删除根目录');
    if (this.files.delete(path)) {
      this.trigger('delete', path);
      return;
    }
    if (this.folders.has(path)) {
      const prefix = `${path}/`;
      for (const f of [...this.folders]) {
        if (f === path || f.startsWith(prefix)) this.folders.delete(f);
      }
      for (const p of [...this.files.keys()]) {
        if (p.startsWith(prefix)) this.files.delete(p);
      }
      this.trigger('delete', path);
      return;
    }
    throw new Error(`路径不存在: "${path}"`);
  }
}
