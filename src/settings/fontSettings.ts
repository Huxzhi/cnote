import type { App } from '../App.ts'
import { Setting } from './controls.ts'
import { normalizeFontFamily } from './deviceSettings.ts'

interface FontFaceInfo {
  family: string
}

export function fontFamilies(faces: readonly FontFaceInfo[]): string[] {
  const names = faces.map(face => normalizeFontFamily(face.family)).filter(Boolean)
  return [...new Set(names)].sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

/** 仅在当前设置窗口保留列表，切换主题时复用。 */
export function createFontSettings(app: App, signal: AbortSignal): HTMLElement {
  const section = document.createElement('section')
  section.className = 'settings-fonts'
  const list = document.createElement('datalist')
  list.id = 'settings-local-fonts'
  section.appendChild(list)

  const browser = window as Window & {
    queryLocalFonts?: () => Promise<FontFaceInfo[]>
  }
  const query = browser.queryLocalFonts?.bind(browser)
  const unavailable = '未能读取字体列表，请检查网站权限或直接输入字体名称。'
  const heading = new Setting(section)
    .setHeading()
    .setName('本机字体')
    .setDesc(query
      ? '授权后可搜索已安装的字体，也可直接输入名称。仅在当前浏览器生效。'
      : '当前浏览器或页面不支持读取字体列表，请直接输入字体名称。')
  heading.descEl.setAttribute('role', 'status')
  heading.addButton(button => button
    .setButtonText('读取本机字体')
    .setDisabled(!query)
    .onClick(async () => {
      if (!query) return
      button.setDisabled(true)
      heading.setDesc('正在读取本机字体…')
      list.replaceChildren()
      try {
        const faces = await query()
        if (signal.aborted) return
        const families = fontFamilies(faces)
        for (const name of families) list.appendChild(new Option(name, name))
        heading.setDesc(families.length
          ? `已读取 ${families.length} 个字体系列，可在下方输入名称筛选。`
          : unavailable)
      } catch {
        if (signal.aborted) return
        heading.setDesc(unavailable)
      } finally {
        if (!signal.aborted) button.setDisabled(false)
      }
    }))

  const fields = [
    ['interfaceFont', '界面字体'],
    ['textFont', '正文字体'],
  ] as const
  for (const [key, label] of fields) {
    const row = new Setting(section)
      .setName(label)
      .setDesc('春风又绿江南岸 · Aa 123')
    if (key === 'textFont') row.descEl.classList.add('settings-fonts__text-preview')
    row.addText(text => {
      text.inputEl.setAttribute('aria-label', label)
      text.inputEl.setAttribute('list', list.id)
      text.inputEl.autocomplete = 'off'
      text.inputEl.spellcheck = false
      text.setValue(app.deviceSettings[key])
        .setPlaceholder('默认字体')
        .onChange(value => {
          app.updateDeviceSettings({ [key]: normalizeFontFamily(value) })
        })
      row.addButton(button => {
        button.buttonEl.setAttribute('aria-label', `恢复默认${label}`)
        button.setButtonText('恢复默认').onClick(() => {
          text.setValue('')
          app.updateDeviceSettings({ [key]: '' })
        })
      })
    })
  }
  return section
}
