import { isMap, parseDocument } from 'yaml'
import { basename, joinPath } from '../../vault/adapters/VaultAdapter.ts'
import type { Vault } from '../../vault/vault.ts'

export function folderNotePath(folder: string): string {
  return joinPath(folder, `${basename(folder)}.md`)
}

/** Modify only frontmatter; preserve the body and unrelated YAML fields. */
export function asProjectNote(content: string): string {
  const newline = content.includes('\r\n') ? '\r\n' : '\n'
  const match = /^(\uFEFF?)---\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(content)
  const startsWithYaml = /^(?:\uFEFF)?---\r?\n/.test(content)
  if (startsWithYaml && (!match || match.index !== 0))
    throw new Error('笔记的 YAML 未闭合，已保留原文件')
  if (!startsWithYaml)
    return `---${newline}type: project${newline}status: active${newline}---${newline}${content}`
  const document = parseDocument(match![2])
  if (document.errors.length || (document.contents !== null && !isMap(document.contents)))
    throw new Error('笔记的 YAML 不是有效的属性映射，已保留原文件')
  document.set('type', 'project')
  document.set('status', 'active')
  return `${match![1]}---${newline}${document.toString().replace(/\r?\n/g, newline)}---${newline}${content.slice(match![0].length)}`
}

export async function makeProjectFolder(vault: Vault, folder: string): Promise<string> {
  if ((await vault.stat(folder))?.kind !== 'folder') throw new Error('文件夹不存在')
  const path = folderNotePath(folder)
  const stat = await vault.stat(path)
  if (stat && stat.kind !== 'file') throw new Error('同名路径被文件夹占用')
  if (stat) {
    const snapshot = await vault.readTextSnapshot(path)
    await vault.writeText(path, asProjectNote(snapshot.content), { expectedContentHash: snapshot.contentHash })
  } else {
    await vault.writeText(path, asProjectNote(''))
  }
  return path
}
