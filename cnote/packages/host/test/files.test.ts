import assert from 'node:assert/strict'
import test from 'node:test'
import {
  extensionOf,
  imageSize,
  kindForPath,
  mimeForPath,
} from '../src/parser/files.ts'

function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

function gif(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(10)
  bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  const view = new DataView(bytes.buffer)
  view.setUint16(6, width, true)
  view.setUint16(8, height, true)
  return bytes
}

test('maps extensions to kinds and MIME types', () => {
  assert.equal(kindForPath('notes/Note.md'), 'note')
  assert.equal(kindForPath('notes/Note.markdown'), 'note')
  assert.equal(kindForPath('assets/pic.png'), 'attachment')
  assert.equal(kindForPath('assets/doc.pdf'), 'attachment')
  assert.equal(kindForPath('data/file.xyz'), 'other')
  assert.equal(mimeForPath('assets/pic.png'), 'image/png')
  assert.equal(mimeForPath('data/file.xyz'), 'application/octet-stream')
  assert.equal(extensionOf('a/b/c.MD'), 'md')
})

test('reads PNG and GIF dimensions', () => {
  assert.deepEqual(imageSize(png(320, 200), 'png'), {
    width: 320,
    height: 200,
  })
  assert.deepEqual(imageSize(gif(16, 9), 'gif'), {
    width: 16,
    height: 9,
  })
  assert.equal(imageSize(new Uint8Array([1, 2, 3]), 'png'), null)
})

test('reads JPEG dimensions from the SOF marker', () => {
  const bytes = new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, // APP0, length 4
    0xff, 0xc0, 0x00, 0x11, 0x08, // SOF0, length, precision
    0x01, 0x2c, // height = 300
    0x01, 0xf4, // width = 500
    0x00,
  ])
  assert.deepEqual(imageSize(bytes, 'jpg'), {
    width: 500,
    height: 300,
  })
})
