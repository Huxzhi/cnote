import type {
  ScannedVaultEntry,
  VaultAdapter,
  VaultDirectoryBatch,
  VaultEntry,
} from './adapters/VaultAdapter.ts'

export async function scanFileTree(
  adapter: VaultAdapter,
  options: {
    concurrency: number
    include: (entry: VaultEntry) => boolean
    onDirectory: (batch: VaultDirectoryBatch) => void
  },
): Promise<VaultDirectoryBatch[]> {
  const batches: VaultDirectoryBatch[] = []
  let directories = ['']
  while (directories.length > 0) {
    const listed = await mapWithConcurrency(
      directories,
      options.concurrency,
      async (dir) => ({
        dir,
        entries: (await adapter.list(dir)).filter(options.include),
      }),
    )
    const nextDirectories: string[] = []
    for (const result of listed) {
      const scanned = await mapWithConcurrency(
        result.entries,
        options.concurrency,
        async (entry): Promise<ScannedVaultEntry | null> => {
          if (entry.kind === 'folder') {
            nextDirectories.push(entry.path)
            return {
              ...entry,
              stat: { kind: 'folder', mtime: 0, size: 0 },
            }
          }
          const stat = await adapter.stat(entry.path)
          return stat ? { ...entry, stat } : null
        },
      )
      const batch = {
        dir: result.dir,
        entries: sortEntries(
          scanned.filter(
            (entry): entry is ScannedVaultEntry => entry !== null,
          ),
        ),
      }
      batches.push(batch)
      options.onDirectory(batch)
    }
    directories = nextDirectories
  }
  return batches
}

function sortEntries(entries: ScannedVaultEntry[]): ScannedVaultEntry[] {
  return [...entries].sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === 'folder' ? -1 : 1
    return left.name.localeCompare(right.name)
  })
}

async function mapWithConcurrency<T, R>(
  values: readonly T[],
  limit: number,
  mapper: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length)
  let cursor = 0
  const workers = Array.from(
    { length: Math.min(Math.max(1, limit), values.length) },
    async () => {
      while (cursor < values.length) {
        const index = cursor++
        results[index] = await mapper(values[index], index)
      }
    },
  )
  await Promise.all(workers)
  return results
}
