import { Notice } from '../../../components/Notice.ts'
import {
  basename,
  dirname,
  isValidName,
  joinPath,
} from '../../../vault/adapters/VaultAdapter.ts'

interface MarkdownFileTitleOptions {
  getPath: () => string | null
  save: () => void | Promise<void>
  isDirty: () => boolean
  rename: (path: string, nextPath: string) => Promise<void>
}

/** Markdown-only title editor. The visible title omits its fixed .md suffix. */
export class MarkdownFileTitle {
  private readonly containerEl = document.createElement('div')
  private readonly nameButton = document.createElement('button')
  private readonly input = document.createElement('input')
  private readonly options: MarkdownFileTitleOptions
  private editing = false
  private renaming = false

  constructor(anchor: HTMLElement, options: MarkdownFileTitleOptions) {
    this.options = options
    this.containerEl.className = 'markdown-file-title'
    this.containerEl.hidden = true
    this.nameButton.type = 'button'
    this.nameButton.className = 'markdown-file-title__name'
    this.nameButton.title = '点击编辑文件名'
    this.input.type = 'text'
    this.input.className = 'markdown-file-title__input'
    this.input.setAttribute('aria-label', '编辑文件名')
    this.input.hidden = true
    this.containerEl.append(this.nameButton, this.input)
    anchor.before(this.containerEl)

    this.nameButton.addEventListener('click', () => this.beginEdit())
    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault()
        void this.commitEdit()
      } else if (event.key === 'Escape') {
        event.preventDefault()
        this.cancelEdit()
      }
    })
    this.input.addEventListener('blur', () => {
      if (this.editing) void this.commitEdit()
    })
  }

  setPath(path: string | null): void {
    this.containerEl.hidden = path === null
    if (path === null) {
      this.editing = false
      this.input.disabled = false
      this.input.hidden = true
      this.nameButton.hidden = false
      return
    }
    if (this.editing) return
    const title = markdownTitle(path)
    this.nameButton.textContent = title
    this.nameButton.title = `点击编辑文件名：${title}`
  }

  setDisplayOptions(options: { editable: boolean; hidden: boolean }): void {
    this.containerEl.hidden = options.hidden || this.options.getPath() === null
    this.nameButton.disabled = !options.editable
    this.nameButton.title = options.editable ? '点击编辑文件名' : '文件名'
    if (!options.editable && this.editing) this.cancelEdit()
  }

  destroy(): void {
    this.editing = false
    this.containerEl.remove()
  }

  private beginEdit(): void {
    const path = this.options.getPath()
    if (path === null || this.renaming) return
    this.editing = true
    this.input.value = markdownTitle(path)
    this.nameButton.hidden = true
    this.input.hidden = false
    this.input.focus()
    this.input.select()
  }

  private cancelEdit(): void {
    this.editing = false
    this.input.disabled = false
    this.input.hidden = true
    this.nameButton.hidden = false
    this.setPath(this.options.getPath())
  }

  private async commitEdit(): Promise<void> {
    if (!this.editing || this.renaming) return
    const path = this.options.getPath()
    const title = normalizeMarkdownTitle(this.input.value)
    if (path === null) {
      this.cancelEdit()
      return
    }
    if (!isValidName(title)) {
      new Notice(`非法文件名：${title || '不能为空'}`)
      this.input.focus()
      this.input.select()
      return
    }
    if (title === markdownTitle(path)) {
      this.cancelEdit()
      return
    }

    this.renaming = true
    this.input.disabled = true
    try {
      await this.options.save()
      if (this.options.isDirty()) throw new Error('当前修改尚未保存')
      await this.options.rename(
        path,
        joinPath(dirname(path), `${title}.md`),
      )
      this.cancelEdit()
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      new Notice(`重命名失败：${detail}`)
      this.input.disabled = false
      this.input.focus()
      this.input.select()
    } finally {
      this.renaming = false
    }
  }
}

export function markdownTitle(path: string): string {
  return basename(path).replace(/\.md$/i, '')
}

export function normalizeMarkdownTitle(value: string): string {
  return value.trim().replace(/\.md$/i, '')
}
