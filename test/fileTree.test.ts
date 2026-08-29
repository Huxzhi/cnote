import assert from 'node:assert/strict'
import { test } from 'node:test'
import { displayFileTreeName } from '../src/plugins/core/file-explorer/fileTree.ts'

test('file tree hides only the final Markdown extension', () => {
  assert.equal(
    displayFileTreeName({ kind: 'file', name: 'Note.md' }),
    'Note',
  )
  assert.equal(
    displayFileTreeName({ kind: 'file', name: 'Note.MD' }),
    'Note',
  )
  assert.equal(
    displayFileTreeName({ kind: 'file', name: 'Note.md.md' }),
    'Note.md',
  )
  assert.equal(
    displayFileTreeName({ kind: 'file', name: 'Canvas.canvas' }),
    'Canvas.canvas',
  )
  assert.equal(
    displayFileTreeName({ kind: 'folder', name: 'Notes.md' }),
    'Notes.md',
  )
})
