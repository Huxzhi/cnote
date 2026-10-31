/**
 * Lightweight metadata for non-Markdown files: extension-derived MIME type,
 * file kind and (optionally) image dimensions read from a bounded header.
 * No file body is indexed.
 * @module dsh-vault-index/parser/files
 */
const IMAGE_EXTENSIONS = new Set([
    'png',
    'jpg',
    'jpeg',
    'gif',
    'webp',
    'svg',
    'avif',
    'bmp',
    'ico',
]);
const ATTACHMENT_EXTENSIONS = new Set([
    ...IMAGE_EXTENSIONS,
    'pdf',
    'mp3',
    'wav',
    'ogg',
    'm4a',
    'flac',
    'mp4',
    'webm',
    'mov',
    'zip',
]);
const MIME_BY_EXTENSION = {
    md: 'text/markdown',
    markdown: 'text/markdown',
    txt: 'text/plain',
    html: 'text/html',
    css: 'text/css',
    js: 'text/javascript',
    mjs: 'text/javascript',
    ts: 'text/typescript',
    json: 'application/json',
    yaml: 'application/yaml',
    yml: 'application/yaml',
    csv: 'text/csv',
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    avif: 'image/avif',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    flac: 'audio/flac',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    zip: 'application/zip',
};
const HEADER_BYTES = 64 * 1024;
export function extensionOf(path) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}
export function mimeForPath(path) {
    return MIME_BY_EXTENSION[extensionOf(path)] ?? 'application/octet-stream';
}
export function kindForPath(path) {
    const extension = extensionOf(path);
    if (extension === 'md' || extension === 'markdown')
        return 'note';
    return ATTACHMENT_EXTENSIONS.has(extension) ? 'attachment' : 'other';
}
export function isImagePath(path) {
    return IMAGE_EXTENSIONS.has(extensionOf(path));
}
/** Build the persisted lightweight metadata for a non-note file. */
export async function parseAttachment(fs, path, target, options, signal) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const metadata = {
        title: name,
        mime: mimeForPath(path),
    };
    if (!options.parseImageDimensions || !isImagePath(path))
        return metadata;
    try {
        const header = await fs.readByteRange(target, { offset: 0, length: HEADER_BYTES }, signal);
        const size = imageSize(header, extensionOf(path));
        if (size) {
            metadata.width = size.width;
            metadata.height = size.height;
        }
    }
    catch {
        // A malformed or unreadable image only loses dimensions.
    }
    return metadata;
}
/** Parse width/height from a bounded image header. */
export function imageSize(bytes, extension) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    switch (extension) {
        case 'png':
            if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
                return { width: view.getUint32(16), height: view.getUint32(20) };
            }
            return null;
        case 'gif':
            if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49) {
                return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
            }
            return null;
        case 'bmp':
            if (bytes.length >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
                return {
                    width: Math.abs(view.getInt32(18, true)),
                    height: Math.abs(view.getInt32(22, true)),
                };
            }
            return null;
        case 'ico':
            if (bytes.length >= 8 && bytes[0] === 0 && bytes[1] === 0) {
                return {
                    width: bytes[6] === 0 ? 256 : bytes[6],
                    height: bytes[7] === 0 ? 256 : bytes[7],
                };
            }
            return null;
        case 'jpg':
        case 'jpeg':
            return jpegSize(bytes);
        case 'webp':
            return webpSize(bytes);
        default:
            return null;
    }
}
function jpegSize(bytes) {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8)
        return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 2;
    while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) {
            offset++;
            continue;
        }
        const marker = bytes[offset + 1];
        if (marker === 0xd8 || marker === 0xd9) {
            offset += 2;
            continue;
        }
        const length = view.getUint16(offset + 2);
        if (length < 2)
            return null;
        const isSof = marker >= 0xc0 &&
            marker <= 0xcf &&
            marker !== 0xc4 &&
            marker !== 0xc8 &&
            marker !== 0xcc;
        if (isSof) {
            return {
                height: view.getUint16(offset + 5),
                width: view.getUint16(offset + 7),
            };
        }
        offset += 2 + length;
    }
    return null;
}
function webpSize(bytes) {
    if (bytes.length < 30 ||
        String.fromCharCode(...bytes.slice(0, 4)) !== 'RIFF' ||
        String.fromCharCode(...bytes.slice(8, 12)) !== 'WEBP') {
        return null;
    }
    const chunk = String.fromCharCode(...bytes.slice(12, 16));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (chunk === 'VP8X') {
        return {
            width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)),
            height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)),
        };
    }
    if (chunk === 'VP8 ') {
        const width = view.getUint16(26, true) & 0x3fff;
        const height = view.getUint16(28, true) & 0x3fff;
        return { width, height };
    }
    if (chunk === 'VP8L' && bytes[20] === 0x2f) {
        const bits = view.getUint32(21, true);
        return {
            width: 1 + (bits & 0x3fff),
            height: 1 + ((bits >> 14) & 0x3fff),
        };
    }
    return null;
}
