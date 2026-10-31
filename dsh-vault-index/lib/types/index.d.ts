/**
 * DSH Host plugin `dsh-vault-index`.
 *
 * Registers the `vaultIndex` Cordis service and keeps its configuration,
 * watcher and storage lifecycle tied to the owning plugin fiber.
 * @module dsh-vault-index
 */
import { Config as ConfigSchema } from './config.js';
import type { Config as VaultIndexConfig } from './config.js';
import type { VaultHostContext } from './context.js';
export { ConfigSchema as Config };
export * from './api.js';
export { VaultIndexError } from './errors.js';
export type { VaultFileError, VaultIndexErrorCode, VaultIndexErrorInfo, } from './errors.js';
export declare const name = "cnote-index";
export declare const inject: string[];
export declare function apply(ctx: VaultHostContext, config: VaultIndexConfig): void;
