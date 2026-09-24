import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asProjectNote, folderNotePath, makeProjectFolder } from '../src/plugins/folder-notes/projectNote.ts'
import { TestOpfsVault } from './support/opfs.ts'
import { Vault } from '../src/vault/vault.ts'

test('project folder notes preserve body, unrelated fields and reject invalid frontmatter', () => {
  assert.equal(folderNotePath('Projects/Alpha'), 'Projects/Alpha/Alpha.md')
  assert.equal(asProjectNote('# Body'), '---\ntype: project\nstatus: active\n---\n# Body')
  const result = asProjectNote('---\r\nowner: Demo # retained\r\nstatus: done\r\n---\r\n# Body\r\n')
  assert.match(result, /owner: Demo # retained/)
  assert.match(result, /status: active/)
  assert.match(result, /type: project/)
  assert.ok(result.endsWith('# Body\r\n'))
  assert.equal(asProjectNote(result), result)
  assert.throws(() => asProjectNote('---\nstatus: active'), /未闭合/)
  assert.throws(() => asProjectNote('---\n- item\n---\nbody'), /属性映射/)
  assert.throws(() => asProjectNote('---\nkey: [\n---\nbody'), /属性映射/)
})

test('creating a project folder creates its note and safely updates an existing note', async () => {
  const vault = new Vault(new TestOpfsVault({ 'Alpha/other.md': 'untouched' }))
  await vault.initialize()
  try {
    assert.equal(await makeProjectFolder(vault, 'Alpha'), 'Alpha/Alpha.md')
    assert.equal(await vault.read('Alpha/Alpha.md'), '---\ntype: project\nstatus: active\n---\n')
    await vault.write('Alpha/Alpha.md', '---\ntags: [demo]\n---\nOriginal body')
    await makeProjectFolder(vault, 'Alpha')
    const result = await vault.read('Alpha/Alpha.md')
    assert.match(result, /tags: \[\s*demo\s*\]/)
    assert.ok(result.endsWith('Original body'))
    assert.equal(await vault.read('Alpha/other.md'), 'untouched')
    await assert.rejects(makeProjectFolder(vault, 'Missing'), /文件夹不存在/)
  } finally { vault.dispose() }
})
