import type { Vault } from '../../vault/vault.ts'
import {
  type ArchiveDocumentInput,
  type ArchiveDocumentOutput,
  type ArchiveDocumentReference,
  inspectArchiveHead,
  type IncrementalArchiveConfig,
} from './IncrementalArchive.ts'

/** Reads the mutable archive pointer through Vault text-file APIs. */
export async function readMetadataArchiveHead(
  vault: Vault,
  root: string,
): Promise<string | null> {
  const path = `${root}/HEAD.json`
  return (await vault.stat(path)) ? vault.read(path) : null
}

/** Reads every immutable document referenced by one HEAD. */
export async function readMetadataArchiveDocuments(
  vault: Vault,
  root: string,
  head: string,
  config: IncrementalArchiveConfig = {},
): Promise<ArchiveDocumentInput> {
  const references = inspectArchiveHead(head, config)
  return {
    head,
    checkpoint: await vault.read(
      `${root}/checkpoints/${references.checkpoint}.json`,
    ),
    deltas: await Promise.all(
      references.deltas.map((hash) =>
        vault.read(`${root}/deltas/${hash}.json`)),
    ),
  }
}

/** Publishes immutable objects first and updates HEAD only after CAS succeeds. */
export async function publishMetadataArchive(
  vault: Vault,
  root: string,
  output: ArchiveDocumentOutput,
): Promise<boolean> {
  await ensureArchiveDirectories(vault, root)
  if (output.checkpoint)
    await writeImmutable(vault, root, 'checkpoints', output.checkpoint)
  if (output.delta)
    await writeImmutable(vault, root, 'deltas', output.delta)

  const path = `${root}/HEAD.json`
  const current = await readMetadataArchiveHead(vault, root)
  const currentHash = current === null ? null : await hashText(current)
  if (currentHash !== output.expectedHeadHash) return false
  if (currentHash !== output.head.hash)
    await vault.write(path, output.head.content)
  return true
}

export async function clearMetadataArchive(
  vault: Vault,
  root: string,
): Promise<void> {
  if (await vault.stat(root)) await vault.remove(root)
}

export function withMetadataArchiveLock<T>(
  vault: Vault,
  run: () => Promise<T>,
): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  return locks
    ? locks.request(`metadata-cache:${vault.cacheKey}`, run)
    : run()
}

async function writeImmutable(
  vault: Vault,
  root: string,
  directory: 'checkpoints' | 'deltas',
  document: ArchiveDocumentReference,
): Promise<void> {
  const path = `${root}/${directory}/${document.hash}.json`
  if (await vault.stat(path)) {
    if ((await vault.read(path)) !== document.content)
      throw new Error(`Metadata cache hash collision at ${path}`)
    return
  }
  await vault.write(path, document.content)
}

async function ensureArchiveDirectories(
  vault: Vault,
  root: string,
): Promise<void> {
  let current = ''
  for (const segment of root.split('/')) {
    current = current ? `${current}/${segment}` : segment
    if (!(await vault.stat(current))) await vault.mkdir(current)
  }
  for (const path of [`${root}/checkpoints`, `${root}/deltas`])
    if (!(await vault.stat(path))) await vault.mkdir(path)
}

async function hashText(content: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(content),
  )
  return [...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')
}
