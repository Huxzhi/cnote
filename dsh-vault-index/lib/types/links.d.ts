/**
 * Link index: identity maps, resolution, outgoing links and backlinks.
 *
 * Resolution is deliberately global (a new file or alias can resolve links
 * that were previously missing), but updates are incremental: only changed
 * sources, sources that pointed at changed targets, and sources with an
 * unresolved link are recomputed.
 * @module dsh-vault-index/links
 */
import type { LinkResolution, VaultBacklink, VaultLink } from './api.js';
import type { VaultFileRecord } from './parser/types.js';
export interface LinkChangeSet {
    /** Sources whose outgoing resolution changed. */
    sources: string[];
    /** Targets whose backlink set changed. */
    targets: string[];
}
export declare class LinkIndex {
    private readonly records;
    private readonly byPath;
    private readonly byStem;
    private readonly byName;
    private readonly byAlias;
    private readonly outgoing;
    private readonly backlinks;
    private readonly unresolvedSources;
    constructor(records?: Iterable<VaultFileRecord>);
    get size(): number;
    /** Apply one committed batch and report the link-graph delta. */
    applyChanges(upserts: readonly VaultFileRecord[], removals: readonly string[]): LinkChangeSet;
    getOutgoing(path: string): readonly VaultLink[];
    getBacklinks(path: string): readonly VaultBacklink[];
    getTags(): string[];
    getRecord(path: string): VaultFileRecord | undefined;
    allRecords(): IterableIterator<VaultFileRecord>;
    get linkCount(): number;
    get unresolvedLinkCount(): number;
    resolve(target: string, from?: string, kind?: 'wiki' | 'markdown' | 'embed'): LinkResolution;
    private computeOutgoing;
    private resolveTarget;
    private resolvePath;
    private resolveUnique;
    private addIdentity;
    private removeIdentity;
    private collectSourcesReferencing;
    private collectTargetsOfSource;
    private addBacklinks;
    private removeOutgoing;
}
