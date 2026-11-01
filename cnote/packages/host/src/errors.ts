/**
 * Stable error vocabulary for the Vault index.
 *
 * Consumers branch on {@link VaultIndexErrorCode}; messages are diagnostics,
 * not part of the contract. A single-file failure is reported as a
 * {@link VaultFileError} inside a batch or a file record and never rejects
 * {@link VaultIndexService.whenReady}.
 * @module dsh-vault-index/errors
 */

export type VaultIndexErrorCode =
  | 'VAULT_NOT_CONFIGURED'
  | 'VAULT_PATH_INVALID'
  | 'VAULT_NOT_FOUND'
  | 'VAULT_NOT_DIRECTORY'
  | 'VAULT_PERMISSION_DENIED'
  | 'VAULT_LIMIT_EXCEEDED'
  | 'VAULT_SCAN_ABORTED'
  | 'VAULT_SUPERSEDED'
  | 'VAULT_IO_ERROR'
  | 'VAULT_PARSE_FAILED'
  | 'VAULT_UNSUPPORTED_FILE'
  | 'VAULT_STORAGE_FAILED'
  | 'VAULT_STORAGE_DEGRADED'
  | 'VAULT_CURSOR_STALE'
  | 'VAULT_PATH_BLOCKED'
  | 'VAULT_NOT_READY'
  | 'VAULT_ALREADY_EXISTS'
  | 'VAULT_VERSION_CONFLICT'
  | 'VAULT_DISPOSED'

/** Non-fatal error attached to one file record. */
export interface VaultFileError {
  path: string
  code:
    | 'VAULT_IO_ERROR'
    | 'VAULT_PARSE_FAILED'
    | 'VAULT_UNSUPPORTED_FILE'
    | 'VAULT_LIMIT_EXCEEDED'
    | 'VAULT_PERMISSION_DENIED'
  message: string
}

/** Serializable diagnostic carried by status and `vault-index/error`. */
export interface VaultIndexErrorInfo {
  code: VaultIndexErrorCode
  message: string
  /** Vault-relative path, when the error concerns a file. */
  path?: string
  /** Short, sanitized lower-level cause. Never a full stack trace. */
  cause?: string
}

/** Typed error thrown by service methods; `code` is stable. */
export class VaultIndexError extends Error {
  readonly code: VaultIndexErrorCode
  readonly path?: string

  constructor(
    code: VaultIndexErrorCode,
    message: string,
    path?: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'VaultIndexError'
    this.code = code
    this.path = path
  }
}

/** Freeze an error-shaped value for a public snapshot. */
export function freezeErrorInfo<T extends object>(value: T | null): T | null {
  return value === null ? null : Object.freeze({ ...value })
}

interface FsCodedError extends Error {
  name: 'FsError'
  code: string
}

/** Structural check so this module stays free of a runtime `dsh-fs` import. */
function isFsError(error: unknown): error is FsCodedError {
  return (
    error instanceof Error &&
    error.name === 'FsError' &&
    typeof (error as { code?: unknown }).code === 'string'
  )
}

/** Map a filesystem provider failure onto the index's stable vocabulary. */
export function fsErrorCode(error: unknown): VaultIndexErrorCode {
  if (isFsError(error)) {
    switch (error.code) {
      case 'FS_NOT_FOUND':
        return 'VAULT_NOT_FOUND'
      case 'FS_NOT_DIRECTORY':
        return 'VAULT_NOT_DIRECTORY'
      case 'FS_PERMISSION_DENIED':
      case 'FS_SANDBOX_DENIED':
        return 'VAULT_PERMISSION_DENIED'
      case 'FS_TOO_LARGE':
        return 'VAULT_LIMIT_EXCEEDED'
      case 'FS_STALE_VERSION':
      case 'FS_NOT_OBSERVED':
        return 'VAULT_VERSION_CONFLICT'
      case 'FS_ABORTED':
        return 'VAULT_SCAN_ABORTED'
      case 'FS_NOT_TEXT':
      case 'FS_NOT_REGULAR_FILE':
        return 'VAULT_UNSUPPORTED_FILE'
      default:
        return 'VAULT_IO_ERROR'
    }
  }
  return 'VAULT_IO_ERROR'
}

/** Convert a filesystem failure into a file-scoped error. */
export function toFileError(
  error: unknown,
  path: string,
  fallbackCode: VaultFileError['code'] = 'VAULT_IO_ERROR',
): VaultFileError {
  if (error instanceof VaultIndexError) {
    return {
      path,
      code: fileCodeOf(error.code, fallbackCode),
      message: error.message,
    }
  }
  const code = fsErrorCode(error)
  return {
    path,
    code: fileCodeOf(code, fallbackCode),
    message: describeCause(error),
  }
}

function fileCodeOf(
  code: VaultIndexErrorCode,
  fallback: VaultFileError['code'],
): VaultFileError['code'] {
  switch (code) {
    case 'VAULT_IO_ERROR':
    case 'VAULT_PARSE_FAILED':
    case 'VAULT_UNSUPPORTED_FILE':
    case 'VAULT_LIMIT_EXCEEDED':
    case 'VAULT_PERMISSION_DENIED':
      return code
    default:
      return fallback
  }
}

/** Truncate an arbitrary cause into a diagnostic-safe string. */
export function describeCause(error: unknown, limit = 300): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

/** Convert an error into the public diagnostic shape. */
export function toErrorInfo(
  error: unknown,
  fallbackCode: VaultIndexErrorCode = 'VAULT_IO_ERROR',
  path?: string,
): VaultIndexErrorInfo {
  if (error instanceof VaultIndexError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.path ?? path ? { path: error.path ?? path } : {}),
      ...(error.cause !== undefined ? { cause: describeCause(error.cause) } : {}),
    }
  }
  const info: VaultIndexErrorInfo = {
    code: fallbackCode,
    message: describeCause(error),
    ...(path ? { path } : {}),
  }
  return info
}
