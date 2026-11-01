/**
 * Stable error vocabulary for the Vault index.
 *
 * Consumers branch on {@link VaultIndexErrorCode}; messages are diagnostics,
 * not part of the contract. A single-file failure is reported as a
 * {@link VaultFileError} inside a batch or a file record and never rejects
 * {@link VaultIndexService.whenReady}.
 * @module dsh-vault-index/errors
 */
/** Typed error thrown by service methods; `code` is stable. */
export class VaultIndexError extends Error {
    code;
    path;
    constructor(code, message, path, options) {
        super(message, options);
        this.name = 'VaultIndexError';
        this.code = code;
        this.path = path;
    }
}
/** Freeze an error-shaped value for a public snapshot. */
export function freezeErrorInfo(value) {
    return value === null ? null : Object.freeze({ ...value });
}
/** Structural check so this module stays free of a runtime `dsh-fs` import. */
function isFsError(error) {
    return (error instanceof Error &&
        error.name === 'FsError' &&
        typeof error.code === 'string');
}
/** Map a filesystem provider failure onto the index's stable vocabulary. */
export function fsErrorCode(error) {
    if (isFsError(error)) {
        switch (error.code) {
            case 'FS_NOT_FOUND':
                return 'VAULT_NOT_FOUND';
            case 'FS_NOT_DIRECTORY':
                return 'VAULT_NOT_DIRECTORY';
            case 'FS_PERMISSION_DENIED':
            case 'FS_SANDBOX_DENIED':
                return 'VAULT_PERMISSION_DENIED';
            case 'FS_TOO_LARGE':
                return 'VAULT_LIMIT_EXCEEDED';
            case 'FS_STALE_VERSION':
            case 'FS_NOT_OBSERVED':
                return 'VAULT_VERSION_CONFLICT';
            case 'FS_ABORTED':
                return 'VAULT_SCAN_ABORTED';
            case 'FS_NOT_TEXT':
            case 'FS_NOT_REGULAR_FILE':
                return 'VAULT_UNSUPPORTED_FILE';
            default:
                return 'VAULT_IO_ERROR';
        }
    }
    return 'VAULT_IO_ERROR';
}
/** Convert a filesystem failure into a file-scoped error. */
export function toFileError(error, path, fallbackCode = 'VAULT_IO_ERROR') {
    if (error instanceof VaultIndexError) {
        return {
            path,
            code: fileCodeOf(error.code, fallbackCode),
            message: error.message,
        };
    }
    const code = fsErrorCode(error);
    return {
        path,
        code: fileCodeOf(code, fallbackCode),
        message: describeCause(error),
    };
}
function fileCodeOf(code, fallback) {
    switch (code) {
        case 'VAULT_IO_ERROR':
        case 'VAULT_PARSE_FAILED':
        case 'VAULT_UNSUPPORTED_FILE':
        case 'VAULT_LIMIT_EXCEEDED':
        case 'VAULT_PERMISSION_DENIED':
            return code;
        default:
            return fallback;
    }
}
/** Truncate an arbitrary cause into a diagnostic-safe string. */
export function describeCause(error, limit = 300) {
    const text = error instanceof Error ? error.message : String(error);
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
}
/** Convert an error into the public diagnostic shape. */
export function toErrorInfo(error, fallbackCode = 'VAULT_IO_ERROR', path) {
    if (error instanceof VaultIndexError) {
        return {
            code: error.code,
            message: error.message,
            ...(error.path ?? path ? { path: error.path ?? path } : {}),
            ...(error.cause !== undefined ? { cause: describeCause(error.cause) } : {}),
        };
    }
    const info = {
        code: fallbackCode,
        message: describeCause(error),
        ...(path ? { path } : {}),
    };
    return info;
}
