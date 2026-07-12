import assert from 'node:assert/strict'
import { test } from 'node:test'
import LZString from 'lz-string'
import { parseExcalidrawDocument } from '../src/plugins/excalidraw/excalidrawDocument.ts'

const SCENE = JSON.stringify({
  type: 'excalidraw',
  version: 2,
  elements: [],
  appState: { viewBackgroundColor: '#fff' },
  files: {},
})

test('standard .excalidraw document round-trips as JSON', () => {
  const document = parseExcalidrawDocument(SCENE, 'drawing.excalidraw')
  assert.equal(document.sceneJson, SCENE)
  assert.equal(document.serialize(SCENE), SCENE)
})

test('.excalidraw.md preserves markdown around a plain json drawing block', () => {
  const markdown = `---\nexcalidraw-plugin: parsed\n---\n\nNotes\n\n# Excalidraw Data\n\n%%\n\`\`\`json\n${SCENE}\n\`\`\`\n%%\n\n# Text Elements\nhello`
  const document = parseExcalidrawDocument(markdown, 'drawing.excalidraw.md')
  assert.deepEqual(JSON.parse(document.sceneJson), JSON.parse(SCENE))

  const nextScene = JSON.stringify({ ...JSON.parse(SCENE), elements: [{ id: 'a' }] })
  const saved = document.serialize(nextScene)
  assert.match(saved, /excalidraw-plugin: parsed/)
  assert.match(saved, /# Text Elements\nhello/)
  assert.deepEqual(
    JSON.parse(parseExcalidrawDocument(saved, 'drawing.excalidraw.md').sceneJson),
    JSON.parse(nextScene),
  )
})

test('.excalidraw.md reads and preserves compressed-json drawing blocks', () => {
  const compressed = LZString.compressToBase64(SCENE).match(/.{1,64}/g)!.join('\n\n')
  const markdown = `# Excalidraw Data\n\n%%\n\`\`\`compressed-json\n${compressed}\n\`\`\`\n%%`
  const document = parseExcalidrawDocument(markdown, 'drawing.excalidraw.md')
  assert.deepEqual(JSON.parse(document.sceneJson), JSON.parse(SCENE))

  const nextScene = JSON.stringify({ ...JSON.parse(SCENE), source: 'cnote' })
  const saved = document.serialize(nextScene)
  assert.match(saved, /```compressed-json/)
  assert.deepEqual(
    JSON.parse(parseExcalidrawDocument(saved, 'drawing.excalidraw.md').sceneJson),
    JSON.parse(nextScene),
  )
})
