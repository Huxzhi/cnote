import { Modal } from '../../../components/Modal.ts'
import { basename } from '../../../vault/vault.ts'

export interface TaggableFile {
  path: string
  tags: readonly string[]
  frontmatter?: Record<string, unknown>
}

export interface TaggedFileResult {
  path: string
  tags: string[]
}

const openTagModals = new WeakMap<HTMLElement, TagFilesModal>()

export function collectTaggedFiles(
  files: readonly TaggableFile[],
  rawTag: string,
): TaggedFileResult[] {
  const target = normalizeTag(rawTag)
  if (!target) return []
  return files
    .map((file) => ({
      path: file.path,
      tags: collectFileTags(file),
    }))
    .filter((file) => file.tags.some((tag) => tagMatches(tag, target)))
    .sort((left, right) => left.path.localeCompare(right.path))
}

export function openTagFilesModal(
  root: HTMLElement,
  tag: string,
  files: readonly TaggableFile[],
  openFile: (path: string) => void | Promise<void>,
): TagFilesModal {
  openTagModals.get(root)?.close()
  let modal: TagFilesModal
  modal = new TagFilesModal(
    root,
    tag,
    collectTaggedFiles(files, tag),
    openFile,
    () => {
      if (openTagModals.get(root) === modal) openTagModals.delete(root)
    },
  )
  openTagModals.set(root, modal)
  modal.open()
  return modal
}

export class TagFilesModal extends Modal {
  private readonly tag: string
  private readonly files: readonly TaggedFileResult[]
  private readonly openFile: (path: string) => void | Promise<void>
  private readonly onClosed: () => void

  constructor(
    root: HTMLElement,
    tag: string,
    files: readonly TaggedFileResult[],
    openFile: (path: string) => void | Promise<void>,
    onClosed: () => void,
  ) {
    super(root)
    this.tag = tag
    this.files = files
    this.openFile = openFile
    this.onClosed = onClosed
    this.contentEl.classList.add('tag-files-modal')
    this.render()
  }

  override onClose(): void {
    this.onClosed()
  }

  private render(): void {
    const header = document.createElement('header')
    header.className = 'tag-files-modal__header'
    const titleGroup = document.createElement('div')
    titleGroup.className = 'tag-files-modal__title-group'
    const title = document.createElement('h2')
    title.className = 'tag-files-modal__title'
    title.textContent = `#${normalizeTag(this.tag)}`
    const count = document.createElement('span')
    count.className = 'tag-files-modal__count'
    count.textContent = `${this.files.length} 篇文章`
    titleGroup.append(title, count)

    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'tag-files-modal__close'
    close.textContent = '×'
    close.title = '关闭'
    close.addEventListener('click', () => this.close())
    header.append(titleGroup, close)
    this.contentEl.appendChild(header)

    if (this.files.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'tag-files-modal__empty'
      empty.textContent = '没有找到带此标签的文章'
      this.contentEl.appendChild(empty)
      return
    }

    const list = document.createElement('div')
    list.className = 'tag-files-modal__list'
    for (const file of this.files) list.appendChild(this.renderFile(file))
    this.contentEl.appendChild(list)
  }

  private renderFile(file: TaggedFileResult): HTMLElement {
    const row = document.createElement('button')
    row.type = 'button'
    row.className = 'tag-files-modal__file'

    const info = document.createElement('span')
    info.className = 'tag-files-modal__file-info'
    const name = document.createElement('span')
    name.className = 'tag-files-modal__file-name'
    name.textContent = basename(file.path).replace(/\.md$/i, '')
    const path = document.createElement('span')
    path.className = 'tag-files-modal__file-path'
    path.textContent = file.path
    info.append(name, path)

    const tags = document.createElement('span')
    tags.className = 'tag-files-modal__tags'
    for (const tag of file.tags) {
      const chip = document.createElement('span')
      chip.className = 'tag-files-modal__tag'
      chip.textContent = `#${tag}`
      tags.appendChild(chip)
    }
    row.append(info, tags)
    row.addEventListener('click', () => {
      this.close()
      void this.openFile(file.path)
    })
    return row
  }
}

export function collectFileTags(file: TaggableFile): string[] {
  const frontmatterTags = normalizeFrontmatterTags(file.frontmatter?.tags)
  const tags = [...file.tags, ...frontmatterTags]
    .map(normalizeTag)
    .filter(Boolean)
  return [...new Set(tags)].sort((left, right) => left.localeCompare(right))
}

function normalizeFrontmatterTags(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value !== 'string') return []
  return value.split(/[\s,]+/).filter(Boolean)
}

function normalizeTag(value: string): string {
  return value.trim().replace(/^#+/, '').replace(/^\/+|\/+$/g, '')
}

function tagMatches(tag: string, target: string): boolean {
  const normalizedTag = normalizeTag(tag).toLocaleLowerCase()
  const normalizedTarget = normalizeTag(target).toLocaleLowerCase()
  return (
    normalizedTag === normalizedTarget ||
    normalizedTag.startsWith(`${normalizedTarget}/`)
  )
}
