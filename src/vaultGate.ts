import {
  listStoredVaults,
  openVaultViaPicker,
  reopenStoredVault,
} from './vault/adapters/local.ts'
import {
  createManagedVault,
  getManagedStorageStatus,
  listManagedVaults,
  openManagedVault,
} from './vault/adapters/opfs.ts'
import type { VaultAdapter } from './vault/adapters/VaultAdapter.ts'
import { createDemoVault, syncDemoVault } from './demoVault.ts'
import type { OpfsVault } from './vault/adapters/opfs.ts'

export type VaultOpenKind = 'local' | 'opfs'

// 首次启动或主动切换时展示两种并列的 Vault 来源及其历史记录。
export function renderVaultGate(
  root: HTMLElement,
  onOpen: (vault: VaultAdapter, kind: VaultOpenKind, initialFile?: string) => void | Promise<void>,
): void {
  root.innerHTML = ''
  const gate = document.createElement('div')
  gate.className = 'vault-gate'
  const title = document.createElement('div')
  title.className = 'vault-gate__title'
  title.textContent = 'cnote'
  const hint = document.createElement('div')
  hint.className = 'vault-gate__hint'
  hint.textContent = '选择本地文件夹，或打开浏览器中保存的 OPFS Vault'
  const choices = document.createElement('div')
  choices.className = 'vault-gate__choices'

  const local = createColumn('本地文件', '直接读写设备上的文件夹')
  const pick = document.createElement('button')
  pick.type = 'button'
  pick.className = 'vault-gate__btn'
  pick.textContent = '选择新的本地文件夹'
  const localHistoryTitle = createHistoryTitle('之前打开的本地 Vault')
  const localList = document.createElement('div')
  localList.className = 'vault-gate__vaults'
  localList.textContent = '正在读取…'
  const localError = createError()
  local.body.append(pick, localHistoryTitle, localList, localError)

  const managed = createColumn('OPFS', '文件只保存在当前浏览器，可选配置远程同步')
  const createRow = document.createElement('form')
  createRow.className = 'vault-gate__create'
  const nameInput = document.createElement('input')
  nameInput.className = 'vault-gate__input'
  nameInput.placeholder = '不重复的 Vault 名称'
  nameInput.autocomplete = 'off'
  const createButton = document.createElement('button')
  createButton.type = 'submit'
  createButton.className = 'vault-gate__btn'
  createButton.textContent = '新建'
  createRow.append(nameInput, createButton)
  const managedHistoryTitle = createHistoryTitle('浏览器中的 OPFS Vault')
  const managedList = document.createElement('div')
  managedList.className = 'vault-gate__vaults'
  managedList.textContent = '正在读取…'
  const managedError = createError()
  managed.body.append(
    createRow,
    managedHistoryTitle,
    managedList,
    managedError,
  )

  choices.append(local.section, managed.section)
  const demo = document.createElement('section')
  demo.className = 'vault-gate__demo'
  const demoButton = document.createElement('button')
  demoButton.className = 'vault-gate__btn vault-gate__demo-button'
  demoButton.textContent = '体验示例笔记库'
  const demoHint = document.createElement('p')
  demoHint.textContent = '一键体验双链、标签、任务、Base 和 Canvas。自动下载公开示例到独立的浏览器笔记库，无需 Token。'
  const demoStatus = document.createElement('div')
  demoStatus.setAttribute('role', 'status')
  demoStatus.setAttribute('aria-live', 'polite')
  demo.append(demoButton, demoHint, demoStatus)
  gate.append(title, hint, demo, choices)
  root.appendChild(gate)

  let demoVault: OpfsVault | null = null
  demoButton.addEventListener('click', async () => {
    const controls = [...gate.querySelectorAll<HTMLInputElement | HTMLButtonElement>('button, input')]
    const disabled = controls.map(control => control.disabled)
    controls.forEach(control => { control.disabled = true })
    try {
      demoStatus.textContent = '正在准备示例笔记库…'
      demoVault ??= await createDemoVault()
      await syncDemoVault(demoVault, message => { demoStatus.textContent = message })
      demoStatus.textContent = '正在打开示例首页…'
      await onOpen(demoVault, 'opfs', 'Home.md')
    } catch (error) {
      demoStatus.textContent = `示例加载失败：${error instanceof Error ? error.message : String(error)}`
      demoButton.textContent = '重试加载示例'
    } finally {
      controls.forEach((control, index) => { control.disabled = disabled[index]! })
    }
  })

  const showError = (element: HTMLElement, error: unknown) => {
    element.textContent = error instanceof Error ? error.message : String(error)
    element.hidden = false
  }

  pick.addEventListener('click', () => {
    pick.disabled = true
    localError.hidden = true
    void openVaultViaPicker()
      .then((vault) => onOpen(vault, 'local'))
      .catch((error) => {
        pick.disabled = false
        if (error instanceof DOMException && error.name === 'AbortError') return
        showError(localError, error)
      })
  })

  createRow.addEventListener('submit', (event) => {
    event.preventDefault()
    createButton.disabled = true
    managedError.hidden = true
    void createManagedVault(nameInput.value)
      .then((vault) => onOpen(vault, 'opfs'))
      .catch((error) => {
        createButton.disabled = false
        showError(managedError, error)
      })
  })

  void listStoredVaults()
    .then((vaults) => {
      localList.replaceChildren()
      if (vaults.length === 0) {
        localList.appendChild(createEmpty('还没有本地 Vault 记录。'))
        return
      }
      for (const vault of vaults) {
        const open = createVaultButton(
          vault.name,
          permissionText(vault.permission),
        )
        open.addEventListener('click', () => {
          open.disabled = true
          localError.hidden = true
          void reopenStoredVault({ request: true, id: vault.id })
            .then((result) => {
              if (result) onOpen(result, 'local')
              else throw new Error(`无法获得“${vault.name}”的访问权限`)
            })
            .catch((error) => {
              open.disabled = false
              showError(localError, error)
            })
        })
        localList.appendChild(open)
      }
    })
    .catch((error) => {
      localList.replaceChildren()
      showError(localError, error)
    })

  void getManagedStorageStatus()
    .then(async (status) => {
      if (!status.available) {
        createButton.disabled = true
        nameInput.disabled = true
        managedList.textContent = '当前浏览器不支持 OPFS'
        return
      }
      if (!status.persisted)
        managed.subtitle.textContent += '；建议允许持久存储'
      const vaults = await listManagedVaults()
      managedList.replaceChildren()
      if (vaults.length === 0) {
        managedList.appendChild(createEmpty('还没有 OPFS Vault。'))
        return
      }
      for (const vault of vaults) {
        const open = createVaultButton(vault.name, '浏览器存储')
        open.addEventListener('click', () => {
          open.disabled = true
          managedError.hidden = true
          void openManagedVault(vault.name)
            .then((opened) => onOpen(opened, 'opfs'))
            .catch((error) => {
              open.disabled = false
              showError(managedError, error)
            })
        })
        managedList.appendChild(open)
      }
    })
    .catch((error) => {
      managedList.replaceChildren()
      showError(managedError, error)
    })
}

function createColumn(title: string, description: string): {
  section: HTMLElement
  body: HTMLElement
  subtitle: HTMLElement
} {
  const section = document.createElement('section')
  section.className = 'vault-gate__column'
  const heading = document.createElement('h2')
  heading.className = 'vault-gate__section-title'
  heading.textContent = title
  const subtitle = document.createElement('div')
  subtitle.className = 'vault-gate__section-desc'
  subtitle.textContent = description
  const body = document.createElement('div')
  body.className = 'vault-gate__column-body'
  section.append(heading, subtitle, body)
  return { section, body, subtitle }
}

function createHistoryTitle(text: string): HTMLElement {
  const title = document.createElement('div')
  title.className = 'vault-gate__history-title'
  title.textContent = text
  return title
}

function createVaultButton(name: string, detail: string): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'vault-gate__vault'
  const nameElement = document.createElement('span')
  nameElement.className = 'vault-gate__vault-name'
  nameElement.textContent = name
  const detailElement = document.createElement('span')
  detailElement.className = 'vault-gate__vault-detail'
  detailElement.textContent = detail
  button.append(nameElement, detailElement)
  return button
}

function createEmpty(text: string): HTMLElement {
  const element = document.createElement('div')
  element.className = 'vault-gate__empty'
  element.textContent = text
  return element
}

function createError(): HTMLElement {
  const element = document.createElement('div')
  element.className = 'vault-gate__error'
  element.hidden = true
  return element
}

function permissionText(permission: PermissionState): string {
  if (permission === 'granted') return '已授权'
  if (permission === 'prompt') return '打开时需要授权'
  return '需要重新授权'
}
