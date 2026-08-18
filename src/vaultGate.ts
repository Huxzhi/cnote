import {
  getStoredVaultInfo,
  openVaultViaPicker,
  reopenStoredVault,
} from './vault/adapters/local.ts'
import {
  createManagedVault,
  getManagedStorageStatus,
  listManagedVaults,
  openManagedVault,
} from './vault/adapters/opfs.ts'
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

  const managed = document.createElement('section')
  managed.className = 'vault-gate__managed'
  const managedTitle = document.createElement('div')
  managedTitle.className = 'vault-gate__section-title'
  managedTitle.textContent = '浏览器 Vault'
  const managedList = document.createElement('div')
  managedList.className = 'vault-gate__vaults'
  managedList.textContent = '正在读取…'
  const createRow = document.createElement('form')
  createRow.className = 'vault-gate__create'
  const nameInput = document.createElement('input')
  nameInput.className = 'vault-gate__input'
  nameInput.placeholder = '新 Vault 名称'
  nameInput.autocomplete = 'off'
  const createButton = document.createElement('button')
  createButton.type = 'submit'
  createButton.className = 'vault-gate__btn'
  createButton.textContent = '新建'
  const managedError = document.createElement('div')
  managedError.className = 'vault-gate__error'
  managedError.hidden = true
  createRow.append(nameInput, createButton)
  managed.append(managedTitle, managedList, createRow, managedError)

  const showManagedError = (error: unknown) => {
    managedError.textContent = error instanceof Error
      ? error.message
      : String(error)
    managedError.hidden = false
  }

  const renderManagedVaults = async () => {
    const vaults = await listManagedVaults()
    managedList.replaceChildren()
    if (vaults.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'vault-gate__empty'
      empty.textContent = '还没有浏览器 Vault，请先新建一个。'
      managedList.appendChild(empty)
      return
    }
    for (const vault of vaults) {
      const open = document.createElement('button')
      open.type = 'button'
      open.className = 'vault-gate__vault'
      open.textContent = vault.name
      open.addEventListener('click', () => {
        open.disabled = true
        void openManagedVault(vault.name).then(onOpen).catch((error) => {
          open.disabled = false
          showManagedError(error)
        })
      })
      managedList.appendChild(open)
    }
  }

  createRow.addEventListener('submit', (event) => {
    event.preventDefault()
    createButton.disabled = true
    managedError.hidden = true
    void createManagedVault(nameInput.value)
      .then(onOpen)
      .catch((error) => {
        createButton.disabled = false
        showManagedError(error)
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
      if (!managedInfo.available) {
        createButton.disabled = true
        nameInput.disabled = true
        managedList.textContent = '当前浏览器不支持 OPFS'
      } else {
        if (!managedInfo.persisted)
          managedTitle.textContent = '浏览器 Vault（建议允许持久存储）'
        void renderManagedVaults().catch(showManagedError)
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
      gate.insertBefore(reopen, managed)
    })
    .catch(() => {})

  root.appendChild(gate)
}
