/**
 * Stable error vocabulary for the Vault index.
 *
 * Consumers branch on {@link VaultIndexErrorCode}; messages are diagnostics,
 * not part of the contract. A single-file failure is reported as a
 * {@link VaultFileError} inside a batch or a file record and never rejects
 * {@link VaultIndexService.whenReady}.
 * @module dsh-vault-index/errors
 */
export type VaultIndexErrorCode = 'VAULT_NOT_CONFIGURED' | 'VAULT_PATH_INVALID' | 'VAULT_NOT_FOUND' | 'VAULT_NOT_DIRECTORY' | 'VAULT_PERMISSION_DENIED' | 'VAULT_LIMIT_EXCEEDED' | 'VAULT_SCAN_ABORTED' | 'VAULT_SUPERSEDED' | 'VAULT_IO_ERROR' | 'VAULT_PARSE_FAILED' | 'VAULT_UNSUPPORTED_FILE' | 'VAULT_STORAGE_FAILED' | 'VAULT_STORAGE_DEGRADED' | 'VAULT_CURSOR_STALE' | 'VAULT_PATH_BLOCKED' | 'VAULT_NOT_READY' | 'VAULT_ALREADY_EXISTS' | 'VAULT_VERSION_CONFLICT' | 'VAULT_DISPOSED';
/** Non-fatal error attached to one file record. */
export interface VaultFileError {
    path: string;
    code: 'VAULT_IO_ERROR' | 'VAULT_PARSE_FAILED' | 'VAULT_UNSUPPORTED_FILE' | 'VAULT_LIMIT_EXCEEDED' | 'VAULT_PERMISSION_DENIED';
    message: string;
}
/** Serializable diagnostic carried by status and `vault-index/error`. */
export interface VaultIndexErrorInfo {
    code: VaultIndexErrorCode;
    message: string;
    /** Vault-relative path, when the error concerns a file. */
    path?: string;
    /** Short, sanitized lower-level cause. Never a full stack trace. */
    cause?: string;
}
/** Typed error thrown by service methods; `code` is stable. */
export declare class VaultIndexError extends Error {
    readonly code: VaultIndexErrorCode;
    readonly path?: string;
    constructor(code: VaultIndexErrorCode, message: string, path?: string, options?: ErrorOptions);
}
/** Freeze an error-shaped value for a public snapshot. */
export declare function freezeErrorInfo<T extends object>(value: T | null): T | null;
/** Map a filesystem provider failure onto the index's stable vocabulary. */
export declare function fsErrorCode(error: unknown): VaultIndexErrorCode;
/** Convert a filesystem failure into a file-scoped error. */
export declare function toFileError(error: unknown, path: string, fallbackCode?: VaultFileError['code']): VaultFileError;
/** Truncate an arbitrary cause into a diagnostic-safe string. */
export declare function describeCause(error: unknown, limit?: number): string;
/** Convert an error into the public diagnostic shape. */
export declare function toErrorInfo(error: unknown, fallbackCode?: VaultIndexErrorCode, path?: string): VaultIndexErrorInfo;
