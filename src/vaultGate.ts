import {
  getStoredVaultInfo,
  openVaultViaPicker,
  reopenStoredVault,
} from './vault/adapters/local.ts'
import { getManagedStorageStatus, openManagedVault } from './vault/adapters/opfs.ts'
import type { Vault } from './vault/vault.ts'

// 启动门控：本地文件夹直接访问；浏览器托管库使用 OPFS 工作副本。
export function renderVaultGate(
  root: HTMLElement,
  onOpen: (vault: Vault) => void,
): void {
  root.innerHTML = ''
  const gate = document.createElement('div')
  gate.className = 'vault-gate'
  const title = document.createElement('div')
  title.className = 'vault-gate__title'
  title.textContent = 'cnote'
  const hint = document.createElement('div')
  hint.className = 'vault-gate__hint'
  hint.textContent =
    '选择直接访问本地文件夹，或使用支持离线与远程同步的浏览器托管库'

  const managed = document.createElement('button')
  managed.type = 'button'
  managed.className = 'vault-gate__btn'
  managed.textContent = '使用浏览器托管库'
  managed.addEventListener('click', () => {
    managed.disabled = true
    void openManagedVault()
      .then(onOpen)
      .catch(() => {
        managed.disabled = false
      })
  })

  const pick = document.createElement('button')
  pick.type = 'button'
  pick.className = 'vault-gate__btn'
  pick.textContent = '直接打开本地文件夹'
  pick.addEventListener('click', () => {
    void openVaultViaPicker()
      .then(onOpen)
      .catch(() => {}) // 用户取消
  })
  gate.append(title, hint, managed, pick)

  void Promise.all([getStoredVaultInfo(), getManagedStorageStatus()])
    .then(([localInfo, managedInfo]) => {
      if (managedInfo.initialized) {
        managed.textContent = managedInfo.persisted
          ? '重新打开浏览器托管库'
          : '重新打开浏览器托管库（建议允许持久存储）'
      } else if (!managedInfo.available) {
        managed.disabled = true
        managed.title = '当前浏览器不支持 OPFS'
      }

      if (!localInfo) return
      const reopen = document.createElement('button')
      reopen.type = 'button'
      reopen.className = 'vault-gate__btn'
      reopen.textContent = `重新打开本地文件夹 "${localInfo.name}"`
      reopen.addEventListener('click', () => {
        void reopenStoredVault({ request: true })
          .then((vault) => {
            if (vault) onOpen(vault)
          })
          .catch(() => {})
      })
      gate.insertBefore(reopen, pick)
    })
    .catch(() => {})

  root.appendChild(gate)
}
