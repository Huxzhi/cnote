/**
 * Pure Markdown parsing: frontmatter, headings, tags, aliases and outgoing
 * links. No DOM, no CodeMirror state; the Lezer tree is the single source of
 * inline structure, while tags are scanned over the body excluding code ranges.
 * @module dsh-vault-index/parser/markdown
 */
import type { JsonValue } from '../api.js';
import type { VaultFileError } from '../errors.js';
import type { ParsedNote } from './types.js';
/** Empty lexical result used when parsing fails completely. */
export declare function emptyParsedNote(path: string, title: string): ParsedNote;
/** Parse one Markdown document. Pure and reusable across paths. */
export declare function parseMarkdown(content: string, path: string): ParsedNote;
interface FrontmatterSplit {
    yaml: string | null;
    body: string;
    /** Number of complete lines before the body starts. */
    lineOffset: number;
    error: VaultFileError | null;
}
export declare function splitFrontmatter(content: string): FrontmatterSplit;
/** Convert arbitrary YAML/JS values into JSON-safe data. */
export declare function toJsonValue(value: unknown, depth?: number): JsonValue | undefined;
export declare function toStringList(value: JsonValue | undefined): string[];
export declare function dedupeCI(values: readonly string[]): string[];
export declare function isExternalTarget(target: string): boolean;
export declare function createLineStarts(text: string): number[];
/** 1-based line/column for one offset, using a precomputed line index. */
export declare function positionAt(lineStarts: readonly number[], offset: number): {
    line: number;
    column: number;
};
export declare function lineColumn(text: string, offset: number): {
    line: number;
    column: number;
};
export declare function lineAt(text: string, offset: number, lineStarts?: readonly number[]): number;
export declare function filenameStem(path: string): string;
/**
 * Small LRU cache keyed by content hash. Parsing the same bytes under a new
 * path reuses the result; a filename fallback title is recomputed for the new
 * stem, so renames benefit as well.
 */
export declare class ParsedNoteCache {
    private readonly entries;
    private readonly limit;
    constructor(limit?: number);
    get(hash: string, path: string): ParsedNote | null;
    set(hash: string, path: string, note: ParsedNote): void;
    clear(): void;
}
export {};
