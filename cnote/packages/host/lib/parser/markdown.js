/**
 * Pure Markdown parsing: frontmatter, headings, tags, aliases and outgoing
 * links. No DOM, no CodeMirror state; the Lezer tree is the single source of
 * inline structure, while tags are scanned over the body excluding code ranges.
 * @module dsh-vault-index/parser/markdown
 */
import { Autolink, GFM, parser as baseMarkdownParser, } from '@lezer/markdown';
import { parse as parseYaml } from 'yaml';
const FRONTMATTER_LIMIT = 64 * 1024;
const INLINE_TAG_RE = /(?<!\S)#([\p{L}_][\p{L}\p{N}_/-]*)/gu;
const EXTERNAL_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const MAX_JSON_DEPTH = 8;
const MAX_JSON_ITEMS = 1000;
const MAX_TEXT = 10_000;
// ── Lezer extension: [[wiki]] and ![[embed]] ────────────────────────────────
const wikiEmbedParser = {
    name: 'VaultWikiEmbed',
    before: 'Image',
    parse(cx, next, pos) {
        if (next !== 33 /* ! */ ||
            cx.char(pos + 1) !== 91 /* [ */ ||
            cx.char(pos + 2) !== 91 /* [ */) {
            return -1;
        }
        let end = pos + 3;
        while (end < cx.end) {
            if (cx.char(end) === 93 /* ] */ && cx.char(end + 1) === 93)
                break;
            end++;
        }
        if (end >= cx.end)
            return -1;
        let pipe = -1;
        for (let i = pos + 3; i < end; i++) {
            if (cx.char(i) === 124 /* | */) {
                pipe = i;
                break;
            }
        }
        const children = pipe === -1
            ? [
                cx.elt('WikiEmbedMark', pos, pos + 3),
                cx.elt('WikiEmbedTarget', pos + 3, end),
                cx.elt('WikiEmbedMark', end, end + 2),
            ]
            : [
                cx.elt('WikiEmbedMark', pos, pos + 3),
                cx.elt('WikiEmbedTarget', pos + 3, pipe),
                cx.elt('WikiEmbedMark', pipe, pipe + 1),
                cx.elt('WikiEmbedAlias', pipe + 1, end),
                cx.elt('WikiEmbedMark', end, end + 2),
            ];
        return cx.addElement(cx.elt('WikiEmbed', pos, end + 2, children));
    },
};
const wikiLinkParser = {
    name: 'VaultWikiLink',
    before: 'Link',
    parse(cx, next, pos) {
        if (next !== 91 /* [ */ || cx.char(pos + 1) !== 91)
            return -1;
        let end = pos + 2;
        while (end < cx.end) {
            if (cx.char(end) === 93 /* ] */ && cx.char(end + 1) === 93)
                break;
            end++;
        }
        if (end >= cx.end)
            return -1;
        let pipe = -1;
        for (let i = pos + 2; i < end; i++) {
            if (cx.char(i) === 124 /* | */) {
                pipe = i;
                break;
            }
        }
        const children = pipe === -1
            ? [
                cx.elt('WikiLinkMark', pos, pos + 2),
                cx.elt('WikiLinkTarget', pos + 2, end),
                cx.elt('WikiLinkMark', end, end + 2),
            ]
            : [
                cx.elt('WikiLinkMark', pos, pos + 2),
                cx.elt('WikiLinkTarget', pos + 2, pipe),
                cx.elt('WikiLinkMark', pipe, pipe + 1),
                cx.elt('WikiLinkAlias', pipe + 1, end),
                cx.elt('WikiLinkMark', end, end + 2),
            ];
        return cx.addElement(cx.elt('WikiLink', pos, end + 2, children));
    },
};
const wikiConfig = {
    defineNodes: [
        'WikiLink',
        'WikiLinkMark',
        'WikiLinkTarget',
        'WikiLinkAlias',
        'WikiEmbed',
        'WikiEmbedMark',
        'WikiEmbedTarget',
        'WikiEmbedAlias',
    ],
    parseInline: [wikiEmbedParser, wikiLinkParser],
};
const markdownParser = baseMarkdownParser.configure([
    GFM,
    Autolink,
    wikiConfig,
]);
/** Empty lexical result used when parsing fails completely. */
export function emptyParsedNote(path, title) {
    return {
        frontmatter: {},
        title,
        aliases: [],
        tags: [],
        headings: [],
        links: [],
        parseError: {
            path,
            code: 'VAULT_PARSE_FAILED',
            message: 'Markdown parsing failed',
        },
    };
}
/** Parse one Markdown document. Pure and reusable across paths. */
export function parseMarkdown(content, path) {
    const stem = filenameStem(path);
    const split = splitFrontmatter(content);
    const body = split.body;
    let parseError = split.error;
    let tree;
    try {
        tree = markdownParser.parse(body);
    }
    catch (error) {
        return {
            ...emptyParsedNote(path, stem),
            parseError: {
                path,
                code: 'VAULT_PARSE_FAILED',
                message: truncate(`Markdown 解析失败：${error instanceof Error ? error.message : String(error)}`, 300),
            },
        };
    }
    const references = collectLinkReferences(tree, body);
    const lineStarts = createLineStarts(body);
    const codeRanges = [];
    const headings = [];
    const links = [];
    const walk = (node, parent) => {
        if (isCodeNode(node.name) || node.name === 'HTMLBlock') {
            codeRanges.push([node.from, node.to]);
            return;
        }
        if (node.name === 'HTMLTag' || node.name === 'HTMLComment') {
            codeRanges.push([node.from, node.to]);
            return;
        }
        if (node.name === 'LinkReference')
            return;
        const headingLevel = headingLevelOf(node.name);
        if (headingLevel !== null) {
            const text = headingText(node, body);
            headings.push({
                level: headingLevel,
                text: truncate(text, 1000),
                line: split.lineOffset + lineAt(body, node.from, lineStarts),
            });
        }
        switch (node.name) {
            case 'WikiLink': {
                const targetNode = node.getChild('WikiLinkTarget');
                if (!targetNode)
                    break;
                const aliasNode = node.getChild('WikiLinkAlias');
                addLink(links, {
                    kind: 'wiki',
                    rawTarget: body.slice(targetNode.from, targetNode.to),
                    label: aliasNode ? body.slice(aliasNode.from, aliasNode.to) : null,
                    from: node.from,
                    lineStarts,
                });
                return;
            }
            case 'WikiEmbed': {
                const targetNode = node.getChild('WikiEmbedTarget');
                if (!targetNode)
                    break;
                const aliasNode = node.getChild('WikiEmbedAlias');
                addLink(links, {
                    kind: 'embed',
                    rawTarget: body.slice(targetNode.from, targetNode.to),
                    label: aliasNode ? body.slice(aliasNode.from, aliasNode.to) : null,
                    from: node.from,
                    lineStarts,
                });
                return;
            }
            case 'Link':
            case 'Image': {
                const url = resolveLinkUrl(node, body, references);
                if (url === null || url === '')
                    break;
                addLink(links, {
                    kind: node.name === 'Image' ? 'embed' : 'markdown',
                    rawTarget: url,
                    label: markdownLabel(node, body),
                    from: node.from,
                    lineStarts,
                });
                return;
            }
            case 'Autolink': {
                const urlNode = node.getChild('URL');
                if (!urlNode)
                    break;
                addLink(links, {
                    kind: 'markdown',
                    rawTarget: body.slice(urlNode.from, urlNode.to),
                    label: body.slice(urlNode.from, urlNode.to),
                    from: node.from,
                    lineStarts,
                });
                return;
            }
            default:
                break;
        }
        for (let child = node.firstChild; child; child = child.nextSibling) {
            walk(child, node.name);
        }
        void parent;
    };
    walk(tree.topNode, null);
    const frontmatter = parseFrontmatterRecord(split.yaml, path);
    if (frontmatter.error)
        parseError = frontmatter.error;
    const title = nonEmptyString(frontmatter.value.title) ??
        headings.find((heading) => heading.level === 1)?.text ??
        stem;
    const tags = dedupeCI([
        ...toStringList(frontmatter.value.tags),
        ...toStringList(frontmatter.value.tag),
        ...scanInlineTags(body, codeRanges),
    ]);
    const aliases = dedupeCI([
        ...toStringList(frontmatter.value.aliases),
        ...toStringList(frontmatter.value.alias),
    ]);
    return {
        frontmatter: frontmatter.value,
        title: truncate(title, 1000),
        aliases,
        tags,
        headings,
        links: dedupeLinks(links).map((link) => ({
            ...link,
            line: link.line + split.lineOffset,
        })),
        parseError,
    };
}
export function splitFrontmatter(content) {
    const withoutBom = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
    if (!withoutBom.startsWith('---')) {
        return { yaml: null, body: withoutBom, lineOffset: 0, error: null };
    }
    const firstLineEnd = lineEnd(withoutBom, 0);
    if (firstLineEnd < 0) {
        return { yaml: null, body: withoutBom, lineOffset: 0, error: null };
    }
    const opening = withoutBom.slice(0, firstLineEnd).replace(/\r$/, '').trim();
    if (opening !== '---') {
        return { yaml: null, body: withoutBom, lineOffset: 0, error: null };
    }
    let lineStart = nextLineStart(firstLineEnd);
    let lineOffset = 1;
    while (lineStart < withoutBom.length) {
        const end = lineEnd(withoutBom, lineStart);
        const text = withoutBom
            .slice(lineStart, end < 0 ? withoutBom.length : end)
            .replace(/\r$/, '')
            .trim();
        if (text === '---' || text === '...') {
            const bodyStart = end < 0 ? withoutBom.length : nextLineStart(end);
            const yaml = withoutBom.slice(nextLineStart(firstLineEnd), lineStart);
            const normalizedYaml = yaml.replace(/\r\n/g, '\n');
            return {
                yaml: normalizedYaml.endsWith('\n')
                    ? normalizedYaml.slice(0, -1)
                    : normalizedYaml,
                body: withoutBom.slice(bodyStart),
                lineOffset: lineOffset + 1,
                error: null,
            };
        }
        if (end < 0)
            break;
        lineStart = nextLineStart(end);
        lineOffset++;
    }
    return {
        yaml: null,
        body: withoutBom,
        lineOffset: 0,
        error: null,
    };
}
function parseFrontmatterRecord(yaml, path) {
    if (yaml === null || yaml.trim() === '') {
        return { value: {}, error: null };
    }
    if (Buffer.byteLength(yaml, 'utf8') > FRONTMATTER_LIMIT) {
        return {
            value: {},
            error: {
                path,
                code: 'VAULT_LIMIT_EXCEEDED',
                message: `frontmatter 超过 ${FRONTMATTER_LIMIT} 字节上限`,
            },
        };
    }
    try {
        const parsed = parseYaml(yaml, {
            schema: 'core',
            maxAliasCount: 100,
            intAsBigInt: true,
            strict: true,
            prettyErrors: false,
        });
        if (!isPlainObject(parsed))
            return { value: {}, error: null };
        const value = {};
        for (const [key, item] of Object.entries(parsed)) {
            const converted = toJsonValue(item, 0);
            if (converted !== undefined)
                value[key] = converted;
        }
        return { value, error: null };
    }
    catch (error) {
        return {
            value: {},
            error: {
                path,
                code: 'VAULT_PARSE_FAILED',
                message: truncate(`frontmatter YAML 解析失败：${error instanceof Error ? error.message : String(error)}`, 300),
            },
        };
    }
}
/** Convert arbitrary YAML/JS values into JSON-safe data. */
export function toJsonValue(value, depth = 0) {
    if (value === null || value === undefined)
        return null;
    switch (typeof value) {
        case 'string':
            return truncate(value, MAX_TEXT);
        case 'boolean':
            return value;
        case 'number':
            return Number.isFinite(value) ? value : String(value);
        case 'bigint': {
            const number = Number(value);
            return Number.isSafeInteger(number) ? number : value.toString();
        }
        case 'function':
        case 'symbol':
            return undefined;
        default:
            break;
    }
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
    }
    if (depth >= MAX_JSON_DEPTH)
        return '[max depth]';
    if (Array.isArray(value)) {
        const out = [];
        for (const item of value.slice(0, MAX_JSON_ITEMS)) {
            const converted = toJsonValue(item, depth + 1);
            if (converted !== undefined)
                out.push(converted);
        }
        return out;
    }
    if (value instanceof Map || value instanceof Set)
        return '[unsupported]';
    if (isPlainObject(value)) {
        const out = {};
        let count = 0;
        for (const [key, item] of Object.entries(value)) {
            if (count++ >= MAX_JSON_ITEMS)
                break;
            const converted = toJsonValue(item, depth + 1);
            if (converted !== undefined)
                out[key] = converted;
        }
        return out;
    }
    return String(value);
}
// ── Tags and strings ─────────────────────────────────────────────────────────
function scanInlineTags(body, codeRanges) {
    const out = [];
    INLINE_TAG_RE.lastIndex = 0;
    let match;
    while ((match = INLINE_TAG_RE.exec(body)) !== null) {
        const from = match.index;
        if (inRanges(from, codeRanges))
            continue;
        const tag = match[1].replace(/\/+$/, '');
        if (tag !== '')
            out.push(tag);
    }
    return out;
}
export function toStringList(value) {
    if (typeof value === 'string') {
        return value
            .split(/[,\s]+/)
            .map((item) => item.trim().replace(/^#/, ''))
            .filter(Boolean);
    }
    if (Array.isArray(value)) {
        const out = [];
        for (const item of value)
            out.push(...toStringList(item));
        return out;
    }
    return [];
}
export function dedupeCI(values) {
    const seen = new Set();
    const out = [];
    for (const value of values) {
        const trimmed = value.trim();
        const key = trimmed.toLowerCase();
        if (trimmed === '' || seen.has(key))
            continue;
        seen.add(key);
        out.push(trimmed);
    }
    return out;
}
// ── Headings ─────────────────────────────────────────────────────────────────
function headingLevelOf(name) {
    const match = /^(?:ATXHeading|SetextHeading)([1-6])$/.exec(name);
    return match ? Number(match[1]) : null;
}
function headingText(node, body) {
    const raw = body.slice(node.from, node.to);
    if (node.name.startsWith('ATXHeading')) {
        return raw
            .split('\n')[0]
            .replace(/^\s{0,3}#{1,6}\s*/, '')
            .replace(/\s+#+\s*$/, '')
            .trim();
    }
    return raw.split('\n')[0].trim();
}
function addLink(out, input) {
    const raw = input.rawTarget.trim();
    if (raw === '')
        return;
    const anchorIndex = raw.indexOf('#');
    const targetRaw = (anchorIndex < 0 ? raw : raw.slice(0, anchorIndex)).trim();
    const anchor = anchorIndex < 0 ? null : raw.slice(anchorIndex + 1).trim() || null;
    if (targetRaw === '' && anchor === null)
        return;
    const label = input.label?.trim() || null;
    const { line, column } = positionAt(input.lineStarts, input.from);
    out.push({
        kind: input.kind,
        targetRaw,
        anchor,
        label: label === null ? null : truncate(label, 500),
        line,
        column,
        external: isExternalTarget(targetRaw),
    });
}
function resolveLinkUrl(node, body, references) {
    const urlNode = node.getChild('URL');
    if (urlNode)
        return body.slice(urlNode.from, urlNode.to);
    const raw = body.slice(node.from, node.to);
    const labelNode = node.getChild('LinkLabel');
    const referenceKey = labelNode
        ? body
            .slice(labelNode.from, labelNode.to)
            .replace(/^\[/, '')
            .replace(/\]$/, '')
        : raw.startsWith('![')
            ? raw.slice(2, closingBracket(raw, 1))
            : raw.slice(1, closingBracket(raw, 0));
    const resolved = references.get(normalizeReference(referenceKey));
    return resolved ?? null;
}
function markdownLabel(node, body) {
    const raw = body.slice(node.from, node.to);
    const start = raw.startsWith('![') ? 2 : raw.startsWith('[') ? 1 : -1;
    if (start < 0)
        return null;
    const end = closingBracket(raw, start - 1);
    if (end < 0)
        return null;
    return raw.slice(start, end) || null;
}
function closingBracket(raw, openIndex) {
    for (let i = openIndex + 1; i < raw.length; i++) {
        if (raw[i] === ']')
            return i;
    }
    return -1;
}
function collectLinkReferences(tree, body) {
    const refs = new Map();
    const walk = (node) => {
        if (node.name === 'LinkReference') {
            const label = node.getChild('LinkLabel');
            const url = node.getChild('URL');
            if (label && url) {
                refs.set(normalizeReference(body
                    .slice(label.from, label.to)
                    .replace(/^\[/, '')
                    .replace(/\]$/, '')), body.slice(url.from, url.to));
            }
            return;
        }
        for (let child = node.firstChild; child; child = child.nextSibling) {
            walk(child);
        }
    };
    walk(tree.topNode);
    return refs;
}
function normalizeReference(value) {
    return value.trim().replace(/\s+/g, ' ').toLowerCase();
}
function dedupeLinks(links) {
    const seen = new Set();
    const out = [];
    for (const link of links) {
        const key = `${link.line}:${link.column}:${link.kind}:${link.targetRaw}|${link.anchor ?? ''}`;
        if (seen.has(key))
            continue;
        seen.add(key);
        out.push(link);
    }
    return out;
}
export function isExternalTarget(target) {
    if (target.startsWith('//'))
        return true;
    return EXTERNAL_RE.test(target);
}
// ── Position helpers ─────────────────────────────────────────────────────────
export function createLineStarts(text) {
    const starts = [0];
    for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) === 10)
            starts.push(i + 1);
    }
    return starts;
}
/** 1-based line/column for one offset, using a precomputed line index. */
export function positionAt(lineStarts, offset) {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
        const mid = (low + high + 1) >> 1;
        if ((lineStarts[mid] ?? 0) <= offset)
            low = mid;
        else
            high = mid - 1;
    }
    const start = lineStarts[low] ?? 0;
    return { line: low + 1, column: offset - start + 1 };
}
export function lineColumn(text, offset) {
    return positionAt(createLineStarts(text), offset);
}
export function lineAt(text, offset, lineStarts = createLineStarts(text)) {
    return positionAt(lineStarts, offset).line;
}
export function filenameStem(path) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(0, dot) : name;
}
// ── Misc ─────────────────────────────────────────────────────────────────────
function isCodeNode(name) {
    return (name === 'FencedCode' ||
        name === 'CodeBlock' ||
        name === 'InlineCode' ||
        name === 'CodeText');
}
function inRanges(offset, ranges) {
    for (const [start, end] of ranges) {
        if (offset >= start && offset < end)
            return true;
    }
    return false;
}
function isPlainObject(value) {
    if (value === null || typeof value !== 'object')
        return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}
function nonEmptyString(value) {
    if (typeof value !== 'string')
        return null;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
}
function truncate(value, limit) {
    return value.length > limit ? `${value.slice(0, limit)}…` : value;
}
function lineEnd(text, start) {
    const index = text.indexOf('\n', start);
    return index;
}
function nextLineStart(lineEndIndex) {
    return lineEndIndex + 1;
}
/**
 * Small LRU cache keyed by content hash. Parsing the same bytes under a new
 * path reuses the result; a filename fallback title is recomputed for the new
 * stem, so renames benefit as well.
 */
export class ParsedNoteCache {
    entries = new Map();
    limit;
    constructor(limit = 256) {
        this.limit = limit;
    }
    get(hash, path) {
        const entry = this.entries.get(hash);
        if (!entry)
            return null;
        this.entries.delete(hash);
        this.entries.set(hash, entry);
        const stem = filenameStem(path);
        if (entry.stem === stem)
            return entry.note;
        if (entry.note.title !== entry.stem)
            return entry.note;
        return { ...entry.note, title: stem };
    }
    set(hash, path, note) {
        this.entries.delete(hash);
        this.entries.set(hash, { stem: filenameStem(path), note });
        while (this.entries.size > this.limit) {
            const oldest = this.entries.keys().next().value;
            if (oldest === undefined)
                break;
            this.entries.delete(oldest);
        }
    }
    clear() {
        this.entries.clear();
    }
}
