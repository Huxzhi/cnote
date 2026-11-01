import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isUnder,
  joinVaultRelative,
  normalizeVaultPath,
} from '../src/paths.ts'

test('normalizes Vault-relative paths', () => {
  assert.equal(normalizeVaultPath('folder/Note.md'), 'folder/Note.md')
  assert.equal(normalizeVaultPath('folder\\Note.md'), 'folder/Note.md')
  assert.equal(normalizeVaultPath(''), '')
})

test('rejects absolute paths, traversal and empty segments', () => {
  assert.equal(normalizeVaultPath('/etc/passwd'), null)
  assert.equal(normalizeVaultPath('C:/notes/a.md'), null)
  assert.equal(normalizeVaultPath('../escape.md'), null)
  assert.equal(normalizeVaultPath('folder//Note.md'), null)
  assert.equal(normalizeVaultPath('folder/./Note.md'), null)
  assert.equal(normalizeVaultPath('a\0b'), null)
})

test('tests folder containment', () => {
  assert.equal(isUnder('notes/a.md', 'notes'), true)
  assert.equal(isUnder('notes/a.md', ''), true)
  assert.equal(isUnder('other/a.md', 'notes'), false)
  assert.equal(isUnder('notes2/a.md', 'notes'), false)
})

test('joins relative paths without escaping the Vault root', () => {
  assert.equal(joinVaultRelative('a/b', '../c.md'), 'a/c.md')
  assert.equal(joinVaultRelative('', 'a/b.md'), 'a/b.md')
  assert.equal(joinVaultRelative('a', '../../escape.md'), null)
})
