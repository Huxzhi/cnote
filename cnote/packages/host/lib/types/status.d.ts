/**
 * Status tracking for {@link VaultIndexService.status}.
 *
 * The service never hands out its mutable internal state: every accessor
 * returns a frozen snapshot that is replaced when something changes, so a
 * consumer can compare `status` objects by identity and read one consistent
 * view within a synchronous call.
 * @module dsh-vault-index/status
 */
import type { VaultIndexStatus } from './api.js';
import type { VaultIndexErrorInfo } from './errors.js';
export declare function initialStatus(): VaultIndexStatus;
export declare function freezeStatus(value: VaultIndexStatus): VaultIndexStatus;
export declare function freezeError(value: VaultIndexErrorInfo | null): VaultIndexErrorInfo | null;
/**
 * Mutable status holder. `update` replaces the immutable snapshot; callers
 * only ever receive the snapshot.
 */
export declare class StatusTracker {
    private snapshot;
    get current(): VaultIndexStatus;
    update(patch: Partial<VaultIndexStatus>): VaultIndexStatus;
}
