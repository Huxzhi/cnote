import assert from 'node:assert/strict'
import test from 'node:test'
import {
  readConfig,
  resolveConfiguredPath,
  sanitizeExclude,
  type Config,
} from '../src/config.ts'

function volatile<T>(value: T) {
  return { get: () => value }
}

function config(overrides: Partial<Record<keyof Config, unknown>> = {}) {
  return {
    vaultPath: volatile(''),
    exclude: volatile(['.git', 'node_modules']),
    watchMode: volatile('auto'),
    debounceMs: volatile(300),
    pollIntervalMs: volatile(5000),
    maxFiles: volatile(50_000),
    maxNoteBytes: volatile(2 * 1024 * 1024),
    maxDirectoryWatchers: volatile(256),
    parseImageDimensions: volatile(true),
    ...overrides,
  } as unknown as Config
}

test('normalizes an absolute Vault path', () => {
  const windows = resolveConfiguredPath('  C:\\Users\\me\\notes  ')
  assert.equal(windows.error, null)
  assert.match(windows.path, /notes$/)

  const unix = resolveConfiguredPath('/home/me/notes')
  if (process.platform !== 'win32') {
    assert.equal(unix.path, '/home/me/notes')
  }
})

test('rejects relative and NUL paths', () => {
  assert.deepEqual(resolveConfiguredPath('relative/notes'), {
    path: '',
    error: 'Vault 路径必须是绝对路径',
  })
  assert.equal(resolveConfiguredPath('').path, '')
  assert.ok(resolveConfiguredPath('/tmp/a\0b').error)
})

test('sanitizes exclude patterns', () => {
  assert.deepEqual(
    sanitizeExclude([
      '.git',
      ' *.tmp ',
      '../escape',
      '/absolute',
      '!keep',
      '.git',
      '',
    ]),
    ['.git', '*.tmp'],
  )
})

test('reads and clamps volatile configuration', () => {
  const snapshot = readConfig(
    config({
      debounceMs: volatile(1),
      pollIntervalMs: volatile(99),
      maxFiles: volatile(0),
      maxNoteBytes: volatile(10),
      maxDirectoryWatchers: volatile(-1),
      watchMode: volatile('bogus'),
    }),
  )
  assert.equal(snapshot.debounceMs, 100)
  assert.equal(snapshot.pollIntervalMs, 1000)
  assert.equal(snapshot.maxFiles, 1)
  assert.equal(snapshot.maxNoteBytes, 1024)
  assert.equal(snapshot.maxDirectoryWatchers, 0)
  assert.equal(snapshot.watchMode, 'auto')
  assert.deepEqual(snapshot.exclude, ['.git', 'node_modules'])
})

test('leaves an unconfigured Vault path empty', () => {
  const snapshot = readConfig(config())
  assert.equal(snapshot.vaultPath, '')
  assert.equal(snapshot.pathError, null)
})
