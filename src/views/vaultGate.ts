import type { Vault } from '../vault/vault.ts'
import { openVaultViaPicker, getStoredVaultInfo, reopenStoredVault } from '../vault/fsAccess.ts'

// 启动门控：没有 vault 就没有工作区。提供“打开文件夹”，以及存在已存句柄时的“重新打开”。
export function renderVaultGate(root: HTMLElement, onOpen: (vault: Vault) => void): void {
  root.innerHTML = ''
  const gate = document.createElement('div')
  gate.className = 'vault-gate'
  const title = document.createElement('div')
  title.className = 'vault-gate__title'
  title.textContent = 'cnote'
  const hint = document.createElement('div')
  hint.className = 'vault-gate__hint'
  hint.textContent = '打开一个文件夹作为工作库'
  const pick = document.createElement('button')
  pick.type = 'button'
  pick.className = 'vault-gate__btn'
  pick.textContent = '打开文件夹'
  pick.addEventListener('click', () => {
    void openVaultViaPicker()
      .then((v) => onOpen(v))
      .catch(() => {}) // 用户取消
  })
  gate.append(title, hint, pick)

  void getStoredVaultInfo()
    .then((info) => {
      if (!info) return
      const reopen = document.createElement('button')
      reopen.type = 'button'
      reopen.className = 'vault-gate__btn'
      reopen.textContent = `重新打开 "${info.name}"`
      reopen.addEventListener('click', () => {
        void reopenStoredVault({ request: true })
          .then((v) => {
            if (v) onOpen(v)
          })
          .catch(() => {})
      })
      gate.insertBefore(reopen, pick)
    })
    .catch(() => {})

  root.appendChild(gate)
}
