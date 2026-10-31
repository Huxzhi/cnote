/**
 * Status tracking for {@link VaultIndexService.status}.
 *
 * The service never hands out its mutable internal state: every accessor
 * returns a frozen snapshot that is replaced when something changes, so a
 * consumer can compare `status` objects by identity and read one consistent
 * view within a synchronous call.
 * @module dsh-vault-index/status
 */

import type { VaultIndexStatus } from './api.ts'
import type { VaultIndexErrorInfo } from './errors.ts'

export function initialStatus(): VaultIndexStatus {
  return freezeStatus({
    apiVersion: 1,
    generation: 0,
    revision: 0,
    phase: 'unconfigured',
    ready: false,
    settled: true,
    configuredPath: null,
    activePath: null,
    persistence: 'ok',
    fileCount: 0,
    noteCount: 0,
    attachmentCount: 0,
    linkCount: 0,
    unresolvedLinkCount: 0,
    pendingFiles: 0,
    lastError: null,
    configError: null,
    lastReadyAt: null,
    lastSettledAt: null,
  })
}

export function freezeStatus(value: VaultIndexStatus): VaultIndexStatus {
  return Object.freeze({
    ...value,
    lastError: freezeError(value.lastError),
    configError: freezeError(value.configError),
  })
}

export function freezeError(
  value: VaultIndexErrorInfo | null,
): VaultIndexErrorInfo | null {
  return value === null ? null : Object.freeze({ ...value })
}

/**
 * Mutable status holder. `update` replaces the immutable snapshot; callers
 * only ever receive the snapshot.
 */
export class StatusTracker {
  private snapshot = initialStatus()

  get current(): VaultIndexStatus {
    return this.snapshot
  }

  update(patch: Partial<VaultIndexStatus>): VaultIndexStatus {
    this.snapshot = freezeStatus({ ...this.snapshot, ...patch })
    return this.snapshot
  }
}
