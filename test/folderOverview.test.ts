import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  analyzeFolder,
  normalizeResourceFolderNames,
  parseResourceFolderNames,
} from '../src/plugins/folder-overview/folderOverview.ts'

const entries = [
  { name: 'Project.md', path: 'Project/Project.md', kind: 'file' as const },
  { name: 'README.md', path: 'Project/README.md', kind: 'file' as const },
  { name: 'topic', path: 'Project/topic', kind: 'folder' as const },
  { name: 'note.md', path: 'Project/topic/note.md', kind: 'file' as const },
  { name: 'Library', path: 'Project/Library', kind: 'folder' as const },
  { name: 'images', path: 'Project/Library/images', kind: 'folder' as const },
  { name: 'cover.png', path: 'Project/Library/images/cover.png', kind: 'file' as const },
  { name: '归档', path: 'Project/归档', kind: 'folder' as const },
  { name: 'old.md', path: 'Project/归档/old.md', kind: 'file' as const },
  { name: 'other.md', path: 'Elsewhere/other.md', kind: 'file' as const },
]

test('folder overview prefers a direct same-name markdown intro over README', () => {
  const overview = analyzeFolder('Project', entries, ['library', '归档'])
  assert.equal(overview.introPath, 'Project/Project.md')
  assert.equal(overview.totalFiles, 5)
  assert.deepEqual(
    overview.importantFiles.map((file) => file.path),
    ['Project/Project.md', 'Project/README.md', 'Project/topic/note.md'],
  )
  assert.deepEqual(
    overview.importantFolders.map((folder) => folder.path),
    ['Project/topic'],
  )
  assert.deepEqual(
    Object.fromEntries(
      overview.resourceFolders.map((folder) => [
        folder.path,
        [folder.fileCount, folder.folderCount],
      ]),
    ),
    {
      'Project/Library': [1, 2],
      'Project/归档': [1, 1],
    },
  )
})

test('resource folder matching is by complete path segment and case-insensitive', () => {
  const overview = analyzeFolder(
    '',
    [
      { name: 'README.md', path: 'README.md', kind: 'file' },
      { name: 'library', path: 'work/library', kind: 'folder' },
      { name: 'raw.dat', path: 'work/library/raw.dat', kind: 'file' },
      { name: 'library-notes', path: 'work/library-notes', kind: 'folder' },
      { name: 'keep.md', path: 'work/library-notes/keep.md', kind: 'file' },
    ],
    ['LIBRARY'],
  )
  assert.equal(overview.introPath, 'README.md')
  assert.deepEqual(
    overview.resourceFiles.map((file) => file.path),
    ['work/library/raw.dat'],
  )
  assert.ok(
    overview.importantFiles.some(
      (file) => file.path === 'work/library-notes/keep.md',
    ),
  )
})

test('resource folder settings accept commas and lines, reject paths and duplicates', () => {
  assert.deepEqual(
    parseResourceFolderNames('library, 资源库\n归档，LIBRARY'),
    ['library', '资源库', '归档'],
  )
  assert.deepEqual(
    normalizeResourceFolderNames(['valid', 'nested/path', '..', ' VALID ']),
    ['valid'],
  )
})

test('code projects are detected from their indexed project files', () => {
  const overview = analyzeFolder(
    'app',
    [
      { name: 'package.json', path: 'app/package.json', kind: 'file' },
      { name: 'package-lock.json', path: 'app/package-lock.json', kind: 'file' },
      { name: 'README.md', path: 'app/README.md', kind: 'file' },
      { name: 'src', path: 'app/src', kind: 'folder' },
      { name: 'main.ts', path: 'app/src/main.ts', kind: 'file' },
    ],
    [],
  )

  assert.equal(overview.codeProject.isCodeProject, true)
  assert.equal(overview.codeProject.codeFileCount, 1)
  assert.deepEqual(overview.codeProject.projectMarkers, ['app/package.json'])
  assert.deepEqual(overview.codeProject.languages, [
    { name: 'TypeScript', count: 1 },
  ])
  assert.equal(overview.totalFiles, 4)
  assert.ok(
    overview.importantFiles.some(
      (file) => file.path === 'app/package-lock.json',
    ),
  )
})

test('a markdown-only folder remains a content directory', () => {
  const overview = analyzeFolder(
    'notes',
    [
      { name: 'README.md', path: 'notes/README.md', kind: 'file' },
      { name: 'idea.md', path: 'notes/idea.md', kind: 'file' },
    ],
    [],
  )
  assert.equal(overview.codeProject.isCodeProject, false)
  assert.equal(overview.codeProject.codeFileCount, 0)
})
