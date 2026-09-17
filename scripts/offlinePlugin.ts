import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, relative, sep } from 'node:path'
import type { Plugin } from 'vite'
import { createOfflineWorker } from './offlineWorker.ts'

export function offlinePlugin(): Plugin {
  let output: string
  return {
    name: 'cnote-offline-shell',
    apply: 'build',
    configResolved(config) {
      output = resolve(config.root, config.build.outDir)
    },
    async closeBundle() {
      const files: string[] = []
      async function walk(directory: string): Promise<void> {
        for (const entry of await readdir(directory, { withFileTypes: true })) {
          const path = resolve(directory, entry.name)
          if (entry.isDirectory()) await walk(path)
          else if (entry.name !== 'sw.js' && !entry.name.endsWith('.map'))
            files.push(relative(output, path).split(sep).join('/'))
        }
      }
      await walk(output)
      files.sort()
      const hash = createHash('sha256')
      for (const file of files) {
        hash.update(file)
        hash.update(await readFile(resolve(output, file)))
      }
      await writeFile(resolve(output, 'sw.js'), createOfflineWorker(files, hash.digest('hex')))
    },
  }
}
