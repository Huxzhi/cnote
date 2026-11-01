/**
 * Vault-relative path helpers. The public surface uses POSIX separators,
 * no leading slash, and rejects empty segments and traversal.
 * @module dsh-vault-index/paths
 */
export declare function fileNameOf(path: string): string;
export declare function dirNameOf(path: string): string;
export declare function stemOf(path: string): string;
export declare function extensionOf(path: string): string;
/**
 * Normalize a caller-supplied Vault-relative path. Returns `null` when the
 * path is absolute, contains `..`, `.`, empty segments or NUL. An empty string
 * is accepted and means the Vault root (folder queries only).
 */
export declare function normalizeVaultPath(input: string): string | null;
/** True when `path` is `folder` itself or a descendant of it. */
export declare function isUnder(path: string, folder: string): boolean;
/** Join a folder and a direct child name, keeping POSIX separators. */
export declare function joinVaultPath(folder: string, name: string): string;
/** Resolve `..` inside a Vault-relative base without escaping the root. */
export declare function joinVaultRelative(baseFolder: string, relative: string): string | null;
