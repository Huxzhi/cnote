/**
 * Durable index cache: one schema-validated, per-record storage domain per
 * Vault. The Vault remains the source of truth; a corrupt record is backed up
 * and skipped rather than preventing the index from opening.
 * @module dsh-vault-index/store
 */
import { createHash } from 'node:crypto';
import { defineDomain, domainTable, } from '@deepseek-ai/dsh-storage-domain';
import { z } from 'zod';
import { VaultIndexError, describeCause } from "./errors.js";
import { normalizeVaultPath } from "./paths.js";
import { PARSER_VERSION, SCHEMA_VERSION } from "./constants.js";
export { PARSER_VERSION };
const JsonValueSchema = z.lazy(() => z.union([
    z.null(),
    z.boolean(),
    z.number(),
    z.string(),
    z.array(JsonValueSchema),
    z.record(z.string(), JsonValueSchema),
]));
const HeadingSchema = z.object({
    level: z.number().int().min(1).max(6),
    text: z.string(),
    line: z.number().int().positive(),
});
const AttachmentSchema = z.object({
    mime: z.string().min(1),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
});
const MetadataSchema = z.object({
    title: z.string(),
    aliases: z.array(z.string()),
    tags: z.array(z.string()),
    frontmatter: z.record(z.string(), JsonValueSchema),
    headings: z.array(HeadingSchema),
    attachment: AttachmentSchema.nullable(),
});
const LinkSchema = z.object({
    kind: z.enum(['wiki', 'markdown', 'embed']),
    targetRaw: z.string(),
    anchor: z.string().nullable(),
    label: z.string().nullable(),
    line: z.number().int().positive(),
    column: z.number().int().positive(),
    external: z.boolean(),
});
const FileErrorSchema = z.object({
    path: z.string(),
    code: z.enum([
        'VAULT_IO_ERROR',
        'VAULT_PARSE_FAILED',
        'VAULT_UNSUPPORTED_FILE',
        'VAULT_LIMIT_EXCEEDED',
        'VAULT_PERMISSION_DENIED',
    ]),
    message: z.string(),
});
const VaultFileRecordSchema = z.object({
    path: z.string().min(1),
    kind: z.enum(['note', 'attachment', 'other']),
    size: z.number().int().nonnegative(),
    sourceVersion: z.string(),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
    parserVersion: z.number().int().nonnegative(),
    indexedAt: z.number().int().nonnegative(),
    metadata: MetadataSchema,
    links: z.array(LinkSchema),
    parseError: FileErrorSchema.nullable(),
});
const GlobalSchema = z.object({
    vaultPath: z.string(),
    parserVersion: z.number().int().nonnegative(),
    revision: z.number().int().nonnegative(),
    lastScanAt: z.number().int().nonnegative(),
});
/** Stable storage-domain name for one Vault path. */
export function vaultKeyFor(vaultPath) {
    const normalized = process.platform === 'win32' ? vaultPath.toLowerCase() : vaultPath;
    return createHash('sha256').update(normalized).digest('hex').slice(0, 12);
}
export function domainNameFor(vaultPath) {
    // Storage unit names must match /^[a-z][a-z0-9_]*$/, so no hyphens.
    return `vault_index_v1_${vaultKeyFor(vaultPath)}`;
}
export function domainSpecFor(vaultPath) {
    return defineDomain({
        name: domainNameFor(vaultPath),
        version: SCHEMA_VERSION,
        layout: 'per-record',
        invalidRecords: 'backup-and-skip',
        global: {
            schema: GlobalSchema,
            initial: {
                vaultPath: '',
                parserVersion: PARSER_VERSION,
                revision: 0,
                lastScanAt: 0,
            },
        },
        tables: {
            files: domainTable(VaultFileRecordSchema),
        },
    });
}
/**
 * Open the cache domain for `vaultPath`. Records from a different Vault or
 * with invalid paths are ignored; the scanner will overwrite them.
 */
export async function openVaultStore(facility, vaultPath) {
    try {
        const domain = await facility.open(domainSpecFor(vaultPath));
        const global = domain.global.get();
        const table = domain.table('files');
        const records = [];
        if (global.vaultPath === '' || global.vaultPath === vaultPath) {
            for (const [key, record] of table.entries()) {
                if (key !== record.path)
                    continue;
                const normalized = normalizeVaultPath(record.path);
                if (normalized === null || normalized === '')
                    continue;
                records.push(record);
            }
        }
        const store = {
            revision: global.vaultPath === vaultPath ? global.revision : 0,
            parserVersion: global.parserVersion,
            records,
            async put(record) {
                await table.put(record.path, record);
            },
            async delete(path) {
                await table.delete(path);
            },
            async saveMeta(meta) {
                await domain.global.set({
                    vaultPath,
                    parserVersion: PARSER_VERSION,
                    revision: meta.revision,
                    lastScanAt: meta.lastScanAt,
                });
            },
            async close() {
                await domain.close();
            },
        };
        return store;
    }
    catch (error) {
        if (error instanceof VaultIndexError)
            throw error;
        throw new VaultIndexError('VAULT_STORAGE_FAILED', `无法打开索引存储：${describeCause(error)}`, undefined, { cause: error });
    }
}
/** Convert a storage write failure into the public diagnostic shape. */
export function storageError(error) {
    return new VaultIndexError('VAULT_STORAGE_DEGRADED', `索引写入失败：${describeCause(error)}`, undefined, { cause: error });
}
