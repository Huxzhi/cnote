import { dirname, joinPath, splitPath, type VaultAdapter } from './vault/adapters/VaultAdapter.ts'
import { Vault } from './vault/vault.ts'

const notes = import.meta.glob('./demo-notes/**/*.{md,base,canvas}', {
  eager: true, query: '?raw', import: 'default',
})

export async function populateDemoVault(adapter: VaultAdapter, progress: (message: string) => void): Promise<void> {
  const vault = new Vault(adapter)
  const files = Object.entries(notes)
  for (const [index, [source, content]] of files.entries()) {
    const path = source.slice('./demo-notes/'.length)
    progress(`正在写入示例 ${index + 1}/${files.length}…`)
    if (await vault.stat(path)) continue
    let parent = ''
    for (const folder of splitPath(dirname(path))) {
      parent = joinPath(parent, folder)
      if (!(await vault.stat(parent))) await vault.mkdir(parent)
    }
    await vault.write(path, content)
  }
}
