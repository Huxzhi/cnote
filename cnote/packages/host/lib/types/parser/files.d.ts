/**
 * Lightweight metadata for non-Markdown files: extension-derived MIME type,
 * file kind and (optionally) image dimensions read from a bounded header.
 * No file body is indexed.
 * @module dsh-vault-index/parser/files
 */
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs';
import type { VaultFileKind } from '../api.js';
import type { ParsedAttachment } from './types.js';
export declare function extensionOf(path: string): string;
export declare function mimeForPath(path: string): string;
export declare function kindForPath(path: string): VaultFileKind;
export declare function isImagePath(path: string): boolean;
/** Build the persisted lightweight metadata for a non-note file. */
export declare function parseAttachment(fs: FileSystem, path: string, target: FsTarget, options: {
    parseImageDimensions: boolean;
}, signal: AbortSignal | undefined): Promise<ParsedAttachment>;
/** Parse width/height from a bounded image header. */
export declare function imageSize(bytes: Uint8Array, extension: string): {
    width: number;
    height: number;
} | null;
