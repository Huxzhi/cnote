import { Component } from '../events.ts'
import type { PluginManager } from '../plugins/plugins.ts'
import type { StorageLike } from '../workspace/workspace.ts'
import { readAppearance, setTheme, THEMES, type ThemeId } from '../theme.ts'
import { Modal } from './modal.ts'

// 设置：以模态框呈现（不保存到工作区）。
export function openSettingsModal(
  root: HTMLElement,
  manager: PluginManager,
  appearance: StorageLike,
): void {
  const modal = new Modal(root)
  modal.contentEl.classList.add('settings-modal')
  const subs = new Component()

  function render(): void {
    modal.contentEl.innerHTML = ''
    const appearanceHeading = document.createElement('h3')
    appearanceHeading.className = 'settings-view__heading'
    appearanceHeading.textContent = '外观'
    modal.contentEl.appendChild(appearanceHeading)

    const themeRow = document.createElement('div')
    themeRow.className = 'settings-view__row'
    const themeInfo = document.createElement('div')
    const themeName = document.createElement('div')
    themeName.className = 'settings-view__name'
    themeName.textContent = '主题'
    const themeDesc = document.createElement('div')
    themeDesc.className = 'settings-view__desc'
    themeDesc.textContent = '选择界面的默认配色'
    themeInfo.append(themeName, themeDesc)
    const themeSelect = document.createElement('select')
    themeSelect.className = 'settings-view__select'
    themeSelect.value = readAppearance(appearance).theme
    for (const theme of THEMES) {
      const option = document.createElement('option')
      option.value = theme.id
      option.textContent = theme.name
      themeSelect.appendChild(option)
    }
    themeSelect.addEventListener('change', () => {
      setTheme(appearance, themeSelect.value as ThemeId)
    })
    themeRow.append(themeInfo, themeSelect)
    modal.contentEl.appendChild(themeRow)

    const heading = document.createElement('h3')
    heading.className = 'settings-view__heading'
    heading.textContent = '插件'
    modal.contentEl.appendChild(heading)
    for (const { manifest, enabled } of manager.list()) {
      const row = document.createElement('div')
      row.className = 'settings-view__row'
      const info = document.createElement('div')
      const name = document.createElement('div')
      name.className = 'settings-view__name'
      name.textContent = manifest.name
      const desc = document.createElement('div')
      desc.className = 'settings-view__desc'
      desc.textContent = manifest.description
      info.append(name, desc)
      const toggle = document.createElement('input')
      toggle.type = 'checkbox'
      toggle.checked = enabled
      toggle.addEventListener('change', () => {
        if (toggle.checked) void manager.enable(manifest.id)
        else manager.disable(manifest.id)
      })
      row.append(info, toggle)
      modal.contentEl.appendChild(row)
    }
  }

  subs.register(manager.on('change', render))
  modal.onClose(() => subs.unload())
  render()
  modal.open()
}
