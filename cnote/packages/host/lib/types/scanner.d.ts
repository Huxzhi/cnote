/**
 * Recursive Vault scanner. Produces deterministic, Vault-relative file and
 * directory lists while enforcing exclude rules, containment and `maxFiles`.
 * @module dsh-vault-index/scanner
 */
import type { FileSystem, FsTarget, FsVersion } from '@deepseek-ai/dsh-fs';
import type { VaultFileError } from './errors.js';
export interface ScanFileEntry {
    path: string;
    target: FsTarget;
    size: number;
    /** Missing when the provider does not expose a cheap version. */
    version?: FsVersion;
}
export interface ScanDirectory {
    path: string;
    target: FsTarget;
}
export interface ScanResult {
    files: ScanFileEntry[];
    directories: ScanDirectory[];
    errors: VaultFileError[];
}
export interface ScanOptions {
    exclude: readonly string[];
    /** Paths that are invisible to both the index and the file API. */
    blocked?: readonly string[];
    maxFiles: number;
    /** Parallel `listDir` calls; scanner-owned default keeps Host load bounded. */
    concurrency?: number;
}
export type Matcher = (value: string) => boolean;
export declare function compileExclude(patterns: readonly string[]): Matcher[];
/**
 * Match exclude patterns by path segment, so `.git` excludes the directory at
 * any depth and `*.tmp` excludes matching files without treating the whole
 * relative path as one glob.
 */
export declare function isExcludedPath(relativePath: string, matchers: readonly Matcher[]): boolean;
export declare function scanVault(fs: FileSystem, root: FsTarget, options: ScanOptions, signal: AbortSignal): Promise<ScanResult>;
/** Scan a Vault subdirectory; returned paths are prefixed with `basePath`. */
export declare function scanSubtree(fs: FileSystem, root: FsTarget, basePath: string, options: ScanOptions, signal: AbortSignal): Promise<ScanResult>;
