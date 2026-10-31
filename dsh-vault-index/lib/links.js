/**
 * Link index: identity maps, resolution, outgoing links and backlinks.
 *
 * Resolution is deliberately global (a new file or alias can resolve links
 * that were previously missing), but updates are incremental: only changed
 * sources, sources that pointed at changed targets, and sources with an
 * unresolved link are recomputed.
 * @module dsh-vault-index/links
 */
import { isExternalTarget } from "./parser/markdown.js";
import { filenameStem } from "./parser/markdown.js";
export class LinkIndex {
    records = new Map();
    byPath = new Map();
    byStem = new Map();
    byName = new Map();
    byAlias = new Map();
    outgoing = new Map();
    backlinks = new Map();
    unresolvedSources = new Set();
    constructor(records) {
        if (!records)
            return;
        for (const record of records) {
            this.records.set(record.path, record);
            this.addIdentity(record);
        }
        for (const record of this.records.values()) {
            const links = this.computeOutgoing(record);
            this.outgoing.set(record.path, links);
            this.addBacklinks(record.path, links);
            if (hasUnresolved(links))
                this.unresolvedSources.add(record.path);
        }
    }
    get size() {
        return this.records.size;
    }
    /** Apply one committed batch and report the link-graph delta. */
    applyChanges(upserts, removals) {
        const dirtySources = new Set();
        const changedTargets = new Set();
        let identityChanged = false;
        for (const path of removals) {
            const record = this.records.get(path);
            if (!record)
                continue;
            identityChanged = true;
            changedTargets.add(path);
            this.collectSourcesReferencing(path, dirtySources);
            this.collectTargetsOfSource(path, changedTargets);
            this.removeOutgoing(path);
            this.removeIdentity(record);
            this.records.delete(path);
            this.unresolvedSources.delete(path);
            this.backlinks.delete(path);
            dirtySources.add(path);
        }
        for (const record of upserts) {
            const previous = this.records.get(record.path);
            dirtySources.add(record.path);
            if (previous) {
                this.collectSourcesReferencing(record.path, dirtySources);
                this.collectTargetsOfSource(record.path, changedTargets);
                this.removeOutgoing(record.path);
                this.removeIdentity(previous);
                if (identitySignature(previous) !== identitySignature(record)) {
                    identityChanged = true;
                }
            }
            else {
                identityChanged = true;
            }
            this.records.set(record.path, record);
            this.addIdentity(record);
        }
        if (identityChanged) {
            // A new or removed path/stem/name/alias can change the outcome for any
            // stem-, filename-, alias- or ambiguity-resolved link, not only for
            // sources that currently look unresolved. Re-evaluate every source; the
            // per-source comparison below still reports only real changes.
            for (const source of this.records.keys())
                dirtySources.add(source);
        }
        const resolvedSources = [];
        for (const source of dirtySources) {
            const record = this.records.get(source);
            if (!record)
                continue;
            const previous = this.outgoing.get(source) ?? [];
            const next = this.computeOutgoing(record);
            const previousTargets = resolvedTargets(previous);
            const nextTargets = resolvedTargets(next);
            const changed = !sameTargets(previousTargets, nextTargets) ||
                !sameLinkTargets(previous, next);
            this.removeOutgoing(source);
            this.outgoing.set(source, next);
            this.addBacklinks(source, next);
            if (hasUnresolved(next))
                this.unresolvedSources.add(source);
            else
                this.unresolvedSources.delete(source);
            if (changed) {
                resolvedSources.push(source);
                for (const target of previousTargets) {
                    if (!nextTargets.has(target))
                        changedTargets.add(target);
                }
                for (const target of nextTargets) {
                    if (!previousTargets.has(target))
                        changedTargets.add(target);
                }
            }
        }
        return {
            sources: resolvedSources.sort(),
            targets: [...changedTargets].sort(),
        };
    }
    getOutgoing(path) {
        return this.outgoing.get(path) ?? [];
    }
    getBacklinks(path) {
        const target = this.byPath.get(path.toLowerCase());
        if (!target)
            return [];
        const sources = this.backlinks.get(target);
        if (!sources)
            return [];
        return [...sources.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([source, links]) => ({
            source,
            links: links.map((link) => ({ ...link })),
        }));
    }
    getTags() {
        const seen = new Map();
        for (const record of this.records.values()) {
            for (const tag of record.metadata.tags) {
                const key = tag.toLowerCase();
                if (!seen.has(key))
                    seen.set(key, tag);
            }
        }
        return [...seen.values()].sort((a, b) => a.localeCompare(b));
    }
    getRecord(path) {
        const canonical = this.byPath.get(path.toLowerCase());
        return canonical ? this.records.get(canonical) : undefined;
    }
    allRecords() {
        return this.records.values();
    }
    get linkCount() {
        let count = 0;
        for (const record of this.records.values())
            count += record.links.length;
        return count;
    }
    get unresolvedLinkCount() {
        let count = 0;
        for (const links of this.outgoing.values()) {
            for (const link of links) {
                if (!link.external && link.targetPath === null)
                    count++;
            }
        }
        return count;
    }
    resolve(target, from, kind = 'wiki') {
        const anchorIndex = target.indexOf('#');
        const raw = anchorIndex < 0 ? target : target.slice(0, anchorIndex);
        const anchor = anchorIndex < 0 ? null : target.slice(anchorIndex + 1).trim() || null;
        const resolution = this.resolveTarget(raw, from, kind);
        if (resolution.kind !== 'resolved')
            return resolution;
        return { ...resolution, anchor };
    }
    // ── Resolution ────────────────────────────────────────────────────────────
    computeOutgoing(record) {
        return record.links.map((link) => {
            let targetPath = null;
            if (!link.external) {
                const resolution = this.resolveTarget(link.targetRaw, record.path, link.kind);
                if (resolution.kind === 'resolved')
                    targetPath = resolution.path;
            }
            return { source: record.path, ...link, targetPath };
        });
    }
    resolveTarget(rawTarget, from, kind) {
        const raw = decodeTarget(rawTarget);
        if (raw === null)
            return { kind: 'missing' };
        if (raw === '') {
            return from
                ? { kind: 'resolved', path: from, via: 'exact', anchor: null }
                : { kind: 'missing' };
        }
        if (isExternalTarget(raw))
            return { kind: 'missing' };
        const exact = this.resolvePath(raw, from);
        if (exact)
            return exact;
        if (kind === 'wiki' || kind === 'embed') {
            if (!raw.includes('/')) {
                const stem = this.resolveUnique(this.byStem.get(filenameStem(raw).toLowerCase()), 'stem');
                if (stem)
                    return stem;
                const filename = this.resolveUnique(this.byName.get(baseName(raw).toLowerCase()), 'filename');
                if (filename)
                    return filename;
            }
            const alias = this.resolveUnique(this.byAlias.get(raw.toLowerCase()), 'alias');
            if (alias)
                return alias;
        }
        return { kind: 'missing' };
    }
    resolvePath(raw, from) {
        const candidates = [];
        const vaultRaw = raw.startsWith('/') ? raw.slice(1) : raw;
        if (from && !raw.startsWith('/')) {
            const relative = joinRelative(dirName(from), vaultRaw);
            if (relative !== null)
                candidates.push({ path: relative, via: 'relative' });
        }
        candidates.push({ path: vaultRaw, via: 'exact' });
        const seen = new Set();
        for (const candidate of candidates) {
            for (const variant of pathVariants(candidate.path)) {
                const key = variant.toLowerCase();
                if (seen.has(key))
                    continue;
                seen.add(key);
                const resolved = this.byPath.get(key);
                if (resolved) {
                    return {
                        kind: 'resolved',
                        path: resolved,
                        via: candidate.via,
                        anchor: null,
                    };
                }
            }
        }
        return null;
    }
    resolveUnique(candidates, via) {
        if (!candidates || candidates.size === 0)
            return null;
        if (candidates.size === 1) {
            const [path] = candidates;
            if (path === undefined)
                return null;
            return { kind: 'resolved', path, via, anchor: null };
        }
        return {
            kind: 'ambiguous',
            candidates: [...candidates]
                .sort()
                .map((path) => ({ path, via })),
        };
    }
    // ── Identity maps ─────────────────────────────────────────────────────────
    addIdentity(record) {
        this.byPath.set(record.path.toLowerCase(), record.path);
        addToSet(this.byStem, filenameStem(record.path).toLowerCase(), record.path);
        addToSet(this.byName, baseName(record.path).toLowerCase(), record.path);
        for (const alias of record.metadata.aliases) {
            addToSet(this.byAlias, alias.toLowerCase(), record.path);
        }
    }
    removeIdentity(record) {
        const key = record.path.toLowerCase();
        if (this.byPath.get(key) === record.path)
            this.byPath.delete(key);
        removeFromSet(this.byStem, filenameStem(record.path).toLowerCase(), record.path);
        removeFromSet(this.byName, baseName(record.path).toLowerCase(), record.path);
        for (const alias of record.metadata.aliases) {
            removeFromSet(this.byAlias, alias.toLowerCase(), record.path);
        }
    }
    collectSourcesReferencing(path, out) {
        const sources = this.backlinks.get(path);
        if (!sources)
            return;
        for (const source of sources.keys())
            out.add(source);
    }
    collectTargetsOfSource(path, out) {
        const links = this.outgoing.get(path);
        if (!links)
            return;
        for (const link of links) {
            if (link.targetPath)
                out.add(link.targetPath);
        }
    }
    // ── Outgoing/backlinks ────────────────────────────────────────────────────
    addBacklinks(source, links) {
        for (const link of links) {
            if (!link.targetPath)
                continue;
            let sources = this.backlinks.get(link.targetPath);
            if (!sources) {
                sources = new Map();
                this.backlinks.set(link.targetPath, sources);
            }
            const list = sources.get(source);
            if (list)
                list.push(link);
            else
                sources.set(source, [link]);
        }
    }
    removeOutgoing(source) {
        const links = this.outgoing.get(source);
        if (!links)
            return;
        for (const link of links) {
            if (!link.targetPath)
                continue;
            const sources = this.backlinks.get(link.targetPath);
            if (!sources)
                continue;
            sources.delete(source);
            if (sources.size === 0)
                this.backlinks.delete(link.targetPath);
        }
        this.outgoing.delete(source);
    }
}
// ── Helpers ──────────────────────────────────────────────────────────────────
function addToSet(map, key, value) {
    let set = map.get(key);
    if (!set) {
        set = new Set();
        map.set(key, set);
    }
    set.add(value);
}
function removeFromSet(map, key, value) {
    const set = map.get(key);
    if (!set)
        return;
    set.delete(value);
    if (set.size === 0)
        map.delete(key);
}
function hasUnresolved(links) {
    return links.some((link) => !link.external && link.targetPath === null);
}
function resolvedTargets(links) {
    const out = new Set();
    for (const link of links) {
        if (link.targetPath)
            out.add(link.targetPath);
    }
    return out;
}
function sameTargets(a, b) {
    if (a.size !== b.size)
        return false;
    for (const value of a)
        if (!b.has(value))
            return false;
    return true;
}
function sameLinkTargets(a, b) {
    if (a.length !== b.length)
        return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i]?.targetPath !== b[i]?.targetPath)
            return false;
    }
    return true;
}
function identitySignature(record) {
    return [
        record.path,
        filenameStem(record.path),
        baseName(record.path),
        ...[...record.metadata.aliases].sort(),
    ]
        .join('\0')
        .toLowerCase();
}
function pathVariants(path) {
    const variants = [path];
    if (!baseName(path).includes('.'))
        variants.push(`${path}.md`);
    return variants;
}
function decodeTarget(raw) {
    const trimmed = raw.trim().replace(/^<|>$/g, '');
    let decoded = trimmed;
    try {
        decoded = decodeURIComponent(trimmed);
    }
    catch {
        decoded = trimmed;
    }
    decoded = decoded.replaceAll('\\', '/');
    const query = decoded.indexOf('?');
    if (query >= 0)
        decoded = decoded.slice(0, query);
    return decoded.trim();
}
function baseName(path) {
    return path.slice(path.lastIndexOf('/') + 1);
}
function dirName(path) {
    const index = path.lastIndexOf('/');
    return index < 0 ? '' : path.slice(0, index);
}
function joinRelative(base, relative) {
    const segments = base === '' ? [] : base.split('/');
    for (const segment of relative.split('/')) {
        if (segment === '' || segment === '.')
            continue;
        if (segment === '..') {
            if (segments.length === 0)
                return null;
            segments.pop();
        }
        else {
            segments.push(segment);
        }
    }
    return segments.join('/');
}
