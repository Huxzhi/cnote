/**
 * Durable index cache: one schema-validated, per-record storage domain per
 * Vault. The Vault remains the source of truth; a corrupt record is backed up
 * and skipped rather than preventing the index from opening.
 * @module dsh-vault-index/store
 */
import type { DomainFacility } from '@deepseek-ai/dsh-storage-domain';
import { z } from 'zod';
import { VaultIndexError } from './errors.js';
import type { VaultFileRecord } from './parser/types.js';
import { PARSER_VERSION } from './constants.js';
export { PARSER_VERSION };
export interface StoreMeta {
    revision: number;
    lastScanAt: number;
}
export interface VaultStore {
    readonly revision: number;
    readonly parserVersion: number;
    readonly records: readonly VaultFileRecord[];
    put(record: VaultFileRecord): Promise<void>;
    delete(path: string): Promise<void>;
    saveMeta(meta: StoreMeta): Promise<void>;
    close(): Promise<void>;
}
/** Stable storage-domain name for one Vault path. */
export declare function vaultKeyFor(vaultPath: string): string;
export declare function domainNameFor(vaultPath: string): string;
export declare function domainSpecFor(vaultPath: string): {
    name: string;
    version: number;
    layout: "per-record";
    invalidRecords: "backup-and-skip";
    global: {
        schema: z.ZodObject<{
            vaultPath: z.ZodString;
            parserVersion: z.ZodNumber;
            revision: z.ZodNumber;
            lastScanAt: z.ZodNumber;
        }, z.core.$strip>;
        initial: {
            vaultPath: string;
            parserVersion: number;
            revision: number;
            lastScanAt: number;
        };
    };
    tables: {
        files: import("@deepseek-ai/dsh-storage-domain").DomainTableSpec<string, VaultFileRecord>;
    };
};
/**
 * Open the cache domain for `vaultPath`. Records from a different Vault or
 * with invalid paths are ignored; the scanner will overwrite them.
 */
export declare function openVaultStore(facility: DomainFacility, vaultPath: string): Promise<VaultStore>;
/** Convert a storage write failure into the public diagnostic shape. */
export declare function storageError(error: unknown): VaultIndexError;
