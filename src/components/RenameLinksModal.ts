import { Modal } from './Modal.ts'

/** null cancels the rename; false renames without rewriting references. */
export function askRenameLinks(path: string, count: number): Promise<boolean | null> {
  return new Promise(resolve => {
    const modal = new Modal(document.body)
    let choice: boolean | null = null
    modal.onClose = () => resolve(choice)
    modal.contentEl.setAttribute('role', 'dialog')
    modal.contentEl.setAttribute('aria-modal', 'true')
    modal.contentEl.setAttribute('aria-label', '更新引用链接')
    const title = document.createElement('h3')
    title.textContent = '是否更新引用链接？'
    const description = document.createElement('p')
    description.textContent = `检测到 ${count} 个已索引 Markdown 文件引用“${path}”。本次重命名是否同时更新其中的双链？此选择不会改变默认设置。`
    modal.contentEl.append(title, description)
    const actions = document.createElement('div')
    actions.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap'
    modal.contentEl.append(actions)
    for (const [label, value] of [['取消', null], ['仅重命名', false], ['更新链接并重命名', true]] as const) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = label
      button.addEventListener('click', () => { choice = value; modal.close() })
      actions.append(button)
    }
    modal.open()
    modal.contentEl.querySelector('button')?.focus()
  })
}
