/**
 * Public contract of the Vault index: data types, query/status shapes, the
 * `ctx.vaultIndex` service interface, and the `vault-index/*` event surface.
 *
 * Consumers import this module type-only (`import type {} from
 * 'dsh-vault-index'`) to load the Cordis declaration merging, then declare
 * `inject: ['vaultIndex']`.
 * @module dsh-vault-index/api
 */
import type { VaultFileError, VaultIndexErrorInfo } from './errors.js';
export type VaultFileKind = 'note' | 'attachment' | 'other';
export type LinkKind = 'wiki' | 'markdown' | 'embed';
export type JsonValue = null | boolean | number | string | JsonValue[] | {
    [key: string]: JsonValue;
};
export interface VaultHeading {
    level: number;
    text: string;
    line: number;
}
/** Compact, list-friendly view of one indexed file. */
export interface VaultFileSummary {
    /** Vault-relative path with POSIX separators and no leading slash. */
    path: string;
    name: string;
    extension: string;
    kind: VaultFileKind;
    size: number;
    /** SHA-256 of the parsed text; attachments usually `null`. */
    contentHash: string | null;
    title: string;
    tags: readonly string[];
    aliasCount: number;
    linkCount: number;
    /** Index time, not file modification time. */
    indexedAt: number;
    parseError: VaultFileError | null;
}
export interface VaultMetadata {
    title: string;
    aliases: readonly string[];
    tags: readonly string[];
    frontmatter: Readonly<Record<string, JsonValue>>;
    headings: readonly VaultHeading[];
    /** Lightweight metadata for non-note files; `null` for Markdown notes. */
    attachment: {
        mime: string;
        width?: number;
        height?: number;
    } | null;
}
export interface VaultLink {
    source: string;
    kind: LinkKind;
    /** Target text before anchor/alias splitting, as written in the source. */
    targetRaw: string;
    /** Resolved Vault path; `null` for missing, ambiguous, or external links. */
    targetPath: string | null;
    anchor: string | null;
    label: string | null;
    /** 1-based line number. */
    line: number;
    /** 1-based column number. */
    column: number;
    external: boolean;
}
export interface VaultBacklink {
    source: string;
    links: readonly VaultLink[];
}
/** Persisted raw outgoing link; identity and resolution are derived. */
export interface StoredLink {
    kind: LinkKind;
    targetRaw: string;
    anchor: string | null;
    label: string | null;
    line: number;
    column: number;
    external: boolean;
}
export type LinkResolution = {
    kind: 'resolved';
    path: string;
    via: 'exact' | 'relative' | 'stem' | 'filename' | 'alias';
    anchor: string | null;
} | {
    kind: 'ambiguous';
    candidates: readonly {
        path: string;
        via: 'exact' | 'relative' | 'stem' | 'filename' | 'alias';
    }[];
} | {
    kind: 'missing';
};
export interface VaultQuery {
    kind?: VaultFileKind;
    /** Restrict to a directory and its descendants; empty string means root. */
    folder?: string;
    /** Case-insensitive tag match. */
    tag?: string;
    extension?: string;
    limit?: number;
    cursor?: string | null;
}
export interface VaultFilePage {
    generation: number;
    revision: number;
    total: number;
    items: readonly VaultFileSummary[];
    nextCursor: string | null;
}
export interface VaultFileSnapshot extends VaultFileSummary {
    metadata: VaultMetadata;
    outgoing: readonly VaultLink[];
}
/** Raw asset bytes served to image/PDF views. */
export interface VaultAsset {
    path: string;
    version: string;
    size: number;
    mime: string;
    bytes: Uint8Array;
}
/** Full text content plus the indexed context of one file. */
export interface VaultFileContent {
    path: string;
    /** Opaque version token to send back with a write. */
    version: string;
    size: number;
    contentHash: string;
    content: string;
    metadata: VaultMetadata;
    outgoing: readonly VaultLink[];
    backlinks: readonly VaultBacklink[];
}
export interface VaultWriteOptions {
    /** Required for an existing file; comes from `readFile().version`. */
    expectedVersion?: string;
    /** Allow creating a new file and reject an existing one. */
    create?: boolean;
}
export interface VaultWriteResult {
    path: string;
    version: string;
    size: number;
    contentHash: string;
    created: boolean;
    /** Whether the write was immediately reflected in the index. */
    indexed: boolean;
    warning?: string;
}
export type VaultIndexPhase = 'unconfigured' | 'opening' | 'scanning' | 'resolving' | 'ready' | 'updating' | 'error' | 'disposed';
export interface VaultIndexStatus {
    apiVersion: 1;
    /** Incremented on every start or Vault switch; consumers drop stale events. */
    generation: number;
    /** Incremented once per committed batch within the same generation. */
    revision: number;
    phase: VaultIndexPhase;
    ready: boolean;
    settled: boolean;
    /** Absolute path from configuration. */
    configuredPath: string | null;
    /** Absolute path currently being served; may lag after a failed switch. */
    activePath: string | null;
    persistence: 'ok' | 'degraded' | 'unavailable';
    fileCount: number;
    noteCount: number;
    attachmentCount: number;
    linkCount: number;
    unresolvedLinkCount: number;
    pendingFiles: number;
    /** Fatal or degraded error; per-file errors live on batches/records. */
    lastError: VaultIndexErrorInfo | null;
    /** Configuration error; the previous generation keeps serving when set. */
    configError: VaultIndexErrorInfo | null;
    lastReadyAt: number | null;
    lastSettledAt: number | null;
}
/** Service surface exposed as `ctx.vaultIndex`. */
export interface VaultIndexService {
    readonly apiVersion: 1;
    readonly status: VaultIndexStatus;
    /** Resolve after the first complete index (including link resolution). */
    whenReady(): Promise<void>;
    /** Resolve when the current update queue drains; never starts a scan. */
    whenSettled(): Promise<void>;
    listFiles(query?: VaultQuery): VaultFilePage;
    getFile(path: string): VaultFileSnapshot | null;
    getMetadata(path: string): VaultMetadata | null;
    /** Read text content and context. Blocked paths are refused. */
    readFile(path: string): Promise<VaultFileContent>;
    /** Read raw asset bytes (image, PDF) with a size cap. */
    readAsset(path: string, maxBytes?: number): Promise<VaultAsset>;
    /**
     * Write text through `ctx.fs`. Existing files require `expectedVersion`;
     * creating a new file requires `create: true`.
     */
    writeFile(path: string, content: string, options?: VaultWriteOptions): Promise<VaultWriteResult>;
    getOutgoingLinks(path: string): readonly VaultLink[];
    getBacklinks(path: string): readonly VaultBacklink[];
    resolveLink(target: string, from?: string, kind?: LinkKind): LinkResolution;
    getTags(): readonly string[];
    findByTag(tag: string, query?: Omit<VaultQuery, 'tag'>): VaultFilePage;
    /**
     * Re-check the given paths, or rescan the tree when omitted. The returned
     * promise settles with the batch triggered by this request, not with
     * unrelated queued batches.
     */
    refresh(paths?: readonly string[]): Promise<void>;
}
export interface VaultChangeBatch {
    apiVersion: 1;
    generation: number;
    revision: number;
    cause: 'watch' | 'manual' | 'config' | 'retry';
    upserts: readonly string[];
    removals: readonly string[];
    metadataChanged: readonly string[];
    linkSourcesChanged: readonly string[];
    errors: readonly VaultFileError[];
}
export interface VaultResolvedBatch {
    apiVersion: 1;
    generation: number;
    revision: number;
    cause: 'watch' | 'manual' | 'config' | 'retry';
    /** Sources whose outgoing resolution changed. */
    sources: readonly string[];
    /** Targets whose backlink set changed. */
    targets: readonly string[];
}
export interface VaultConfigChange {
    apiVersion: 1;
    generation: number;
    configuredPath: string | null;
    activePath: string | null;
    error: VaultIndexErrorInfo | null;
}
declare module '@deepseek-ai/cordis' {
    interface Context {
        vaultIndex: VaultIndexService;
    }
    interface Events {
        'vault-index/ready': (status: VaultIndexStatus) => void;
        'vault-index/changed': (batch: VaultChangeBatch) => void;
        'vault-index/resolved': (batch: VaultResolvedBatch) => void;
        'vault-index/error': (error: VaultIndexErrorInfo) => void;
        'vault-index/config-changed': (change: VaultConfigChange) => void;
    }
}
