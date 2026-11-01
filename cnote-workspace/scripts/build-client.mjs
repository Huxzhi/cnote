/**
 * Bundle the workspace client. React stays external because the DSH Client
 * module table provides it; the bundle contains only workspace state and UI.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url))
const packageRoot = path.resolve(here, '..')
const outfile = path.join(packageRoot, 'dist', 'client.cjs')

await build({
  entryPoints: [path.join(packageRoot, 'src', 'client.ts')],
  outfile,
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  external: ['react'],
  minify: true,
  legalComments: 'none',
  charset: 'utf8',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
})

const bundle = fs.readFileSync(outfile, 'utf8')
const wrapped = `window.__ModuleLoader__.load({
  id: 'cnote-workspace',
  factory(require) {
    const module = { exports: {} }
    ;(function (module, exports, require) {
${bundle}
    })(module, module.exports, require)
    return module.exports.default ?? module.exports
  },
})
`
fs.writeFileSync(path.join(packageRoot, 'client.js'), wrapped)
fs.rmSync(path.join(packageRoot, 'dist'), { recursive: true, force: true })
console.log(`cnote-workspace client.js written (${(wrapped.length / 1024).toFixed(1)} KiB)`)
