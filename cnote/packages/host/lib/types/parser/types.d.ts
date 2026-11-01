import type { JsonValue, StoredLink, VaultFileKind, VaultHeading, VaultMetadata } from '../api.js';
import type { VaultFileError } from '../errors.js';
/** Pure parse result for one Markdown note. */
export interface ParsedNote {
    frontmatter: Record<string, JsonValue>;
    title: string;
    aliases: string[];
    tags: string[];
    headings: VaultHeading[];
    links: StoredLink[];
    parseError: VaultFileError | null;
}
/** Lightweight metadata for a non-note file. */
export interface ParsedAttachment {
    title: string;
    mime: string;
    width?: number;
    height?: number;
}
/** One persisted index record: path metadata, parsed content and raw links. */
export interface VaultFileRecord {
    path: string;
    kind: VaultFileKind;
    size: number;
    /** Opaque `FsVersion` string; equality is the only supported operation. */
    sourceVersion: string;
    contentHash: string | null;
    parserVersion: number;
    indexedAt: number;
    metadata: VaultMetadata;
    /** Raw outgoing links; resolution is derived and never persisted. */
    links: StoredLink[];
    parseError: VaultFileError | null;
}
