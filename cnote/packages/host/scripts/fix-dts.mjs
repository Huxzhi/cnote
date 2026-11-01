/**
 * TypeScript rewrites relative `.ts` imports in emitted JavaScript but keeps
 * them in `.d.ts` output. Published declarations must reference `.js`, so this
 * post-build pass rewrites relative specifiers in `lib/types`.
 */
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve('lib/types')

function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      walk(target)
    } else if (entry.isFile() && entry.name.endsWith('.d.ts')) {
      fix(target)
    }
  }
}

function fix(file) {
  const source = fs.readFileSync(file, 'utf8')
  const next = source
    .replace(/(from\s+['"])(\.{1,2}\/[^'"]+)\.ts(['"])/g, '$1$2.js$3')
    .replace(/(import\(['"])(\.{1,2}\/[^'"]+)\.ts(['"]\))/g, '$1$2.js$3')
  if (next !== source) fs.writeFileSync(file, next)
}

if (!fs.existsSync(root)) {
  console.error(`missing declaration output: ${root}`)
  process.exit(1)
}
walk(root)
