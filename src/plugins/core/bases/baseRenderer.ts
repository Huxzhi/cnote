import type { MetadataCache } from '../../../metadata/metadataCache.ts'
import { createBaseFilterEditor, writeBaseFilters } from './baseFilterEditor.ts'
import { appendBaseView, createBaseViewEditor } from './baseViewEditor.ts'
import {
  displayBaseValue,
  displayPropertyName,
  getBaseProperty,
  parseBaseConfig,
  queryBase,
  type BaseConfig,
  type BaseQueryResult,
  type BaseRow,
} from './baseQuery.ts'

export interface BaseRendererOptions {
  source: string
  metadata: MetadataCache
  openFile: (path: string) => void | Promise<void>
  sourcePath?: string
  viewName?: string
  onViewChange?: (name: string) => void
  onSourceChange?: (source: string, viewName?: string) => void
}

const mountedBases = new WeakMap<HTMLElement, {
  source: string; path?: string; editable: boolean; viewName?: string; refresh: () => void
}>()

export function renderBase(
  container: HTMLElement,
  options: BaseRendererOptions,
): void {
  if (!options.metadata.initialized) {
    mountedBases.delete(container)
    container.textContent = '正在初始化索引…'
    return
  }
  const mounted = mountedBases.get(container)
  if (mounted && mounted.source === options.source && mounted.path === options.sourcePath &&
    mounted.editable === Boolean(options.onSourceChange) && mounted.viewName === options.viewName) {
    mounted.refresh()
    return
  }
  mountedBases.delete(container)
  container.replaceChildren()
  container.classList.add('base-renderer')
  const parsed = parseBaseConfig(options.source)
  if (!parsed.config) {
    container.appendChild(createMessage(parsed.error ?? 'Base 配置无效', true))
    return
  }

  const config = parsed.config
  let viewIndex = findViewIndex(config, options.viewName)
  let search = ''
  let pageIndex = 0
  let searchTimer: ReturnType<typeof setTimeout> | undefined
  let refreshPending = false

  const toolbar = document.createElement('div')
  toolbar.className = 'base-renderer__toolbar'

  const viewSelect = document.createElement('select')
  viewSelect.className = 'base-renderer__view-select'
  viewSelect.setAttribute('aria-label', 'Base 视图')
  config.views.forEach((view, index) => {
    const option = document.createElement('option')
    option.value = String(index)
    option.textContent = view.name
    option.selected = index === viewIndex
    viewSelect.appendChild(option)
  })

  const countEl = document.createElement('span')
  countEl.className = 'base-renderer__count'

  const searchInput = document.createElement('input')
  searchInput.type = 'search'
  searchInput.className = 'base-renderer__search'
  searchInput.placeholder = '搜索当前视图'
  searchInput.setAttribute('aria-label', '搜索 Base')

  toolbar.append(viewSelect, countEl, searchInput)

  const body = document.createElement('div')
  body.className = 'base-renderer__body'
  container.append(toolbar, body)

  if (options.onSourceChange) {
    const filterButton = document.createElement('button')
    filterButton.type = 'button'
    filterButton.textContent = '过滤条件'
    filterButton.setAttribute('aria-expanded', 'false')
    toolbar.insertBefore(filterButton, searchInput)
    const addButton = document.createElement('button')
    addButton.type = 'button'
    addButton.textContent = '添加视图'
    addButton.setAttribute('aria-expanded', 'false')
    toolbar.insertBefore(addButton, filterButton)
    let editor: HTMLElement | undefined
    const close = () => {
      editor?.remove(); editor = undefined
      filterButton.setAttribute('aria-expanded', 'false')
      addButton.setAttribute('aria-expanded', 'false')
      addButton.disabled = filterButton.disabled = false
      viewSelect.disabled = false
    }
    addButton.onclick = () => {
      if (editor) { close(); return }
      editor = createBaseViewEditor(config.views.map(view => view.name), (name, type) => {
        const source = appendBaseView(options.source, name, type)
        options.onSourceChange!(source, name.trim())
      }, close)
      viewSelect.disabled = filterButton.disabled = true
      addButton.setAttribute('aria-expanded', 'true')
      container.insertBefore(editor, body)
      editor.querySelector('input')?.focus()
    }
    filterButton.onclick = () => {
      if (editor) { close(); return }
      const properties = new Set(['file.name', 'file.ext', 'file.folder', 'file.path', 'file.tags', 'file.mtime', 'file.size', 'file', 'note.type'])
      for (const file of options.metadata.getFiles()) {
        for (const key of Object.keys(options.metadata.get(file.path)?.frontmatter ?? {})) properties.add(`note.${key}`)
      }
      editor = createBaseFilterEditor({
        global: config.filters,
        local: config.views[viewIndex]?.filters,
        properties: [...properties],
        apply: (global, local) => {
          const source = writeBaseFilters(options.source, global, local, viewIndex)
          const parsed = parseBaseConfig(source)
          if (!parsed.config) throw new Error(parsed.error ?? '过滤条件无效')
          const result = queryBase(parsed.config, options.metadata, viewIndex, '', options.sourcePath)
          if (result.error) throw new Error(result.error)
          options.onSourceChange!(source, config.views[viewIndex].name)
        },
        cancel: close,
      })
      viewSelect.disabled = true
      addButton.disabled = true
      filterButton.setAttribute('aria-expanded', 'true')
      container.insertBefore(editor, body)
    }
  }

  const renderRows = () => {
    body.replaceChildren()
    const result = queryBase(config, options.metadata, viewIndex, search, options.sourcePath)
    countEl.textContent =
      result.rows.length === result.total
        ? `${result.total} 条结果`
        : `${result.rows.length} / ${result.total} 条结果`
    if (result.error) {
      body.appendChild(createMessage(result.error, true))
      return
    }
    if (result.rows.length === 0) {
      body.appendChild(createMessage('没有符合条件的文件'))
      return
    }
    const pageSize = 100
    const pages = Math.max(1, Math.ceil(result.rows.length / pageSize))
    pageIndex = Math.min(pageIndex, pages - 1)
    const drawPage = () => {
      body.replaceChildren()
      const visible = { ...result, rows: result.rows.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize) }
      body.appendChild(result.view.type === 'table'
        ? createTable(visible, config, options.openFile) : createList(visible, config, options.openFile))
      if (pages > 1) {
        const pager = document.createElement('div')
        pager.className = 'base-renderer__pagination'
        const previous = document.createElement('button')
        previous.textContent = '上一页'; previous.disabled = pageIndex === 0
        const next = document.createElement('button')
        next.textContent = '下一页'; next.disabled = pageIndex === pages - 1
        const label = document.createElement('span')
        label.textContent = `第 ${pageIndex + 1} / ${pages} 页 · 每页 ${pageSize} 条`
        previous.onclick = () => { pageIndex--; drawPage() }
        next.onclick = () => { pageIndex++; drawPage() }
        pager.append(previous, label, next); body.append(pager)
      }
    }
    drawPage()
  }

  viewSelect.addEventListener('change', () => {
    viewIndex = Number(viewSelect.value)
    pageIndex = 0
    const view = config.views[viewIndex]
    if (view) options.onViewChange?.(view.name)
    const mounted = mountedBases.get(container)
    if (mounted && view) mounted.viewName = view.name
    renderRows()
  })
  searchInput.addEventListener('input', () => {
    search = searchInput.value
    pageIndex = 0
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => { if (container.contains(searchInput)) renderRows() }, 120)
  })
  renderRows()
  mountedBases.set(container, {
    source: options.source, path: options.sourcePath,
    editable: Boolean(options.onSourceChange), viewName: options.viewName,
    refresh: () => {
      if (refreshPending) return
      refreshPending = true
      requestAnimationFrame(() => {
        refreshPending = false
        if (!container.contains(body)) return
        const top = body.scrollTop
        const left = body.scrollLeft
        renderRows()
        body.scrollTop = top
        body.scrollLeft = left
      })
    },
  })
}

function createList(
  result: BaseQueryResult,
  config: BaseConfig,
  openFile: BaseRendererOptions['openFile'],
): HTMLElement {
  const list = document.createElement('div')
  list.className = 'base-renderer__list'
  const properties = visibleProperties(result)
  const titleProperty = properties[0] ?? 'file.name'
  let previousGroup = Symbol('first') as unknown

  for (const row of result.rows) {
    if (result.view.groupBy) {
      const group = getBaseProperty(row, result.view.groupBy.property)
      if (displayBaseValue(group) !== displayBaseValue(previousGroup)) {
        previousGroup = group
        const heading = document.createElement('div')
        heading.className = 'base-renderer__group'
        heading.textContent =
          displayBaseValue(group) ||
          `无 ${displayPropertyName(result.view.groupBy.property, config)}`
        list.appendChild(heading)
      }
    }

    const rowEl = document.createElement('div')
    rowEl.className = 'base-renderer__list-row'

    const title = createFileButton(
      displayBaseValue(getBaseProperty(row, titleProperty)) || row.file.name,
      row,
      openFile,
    )
    title.classList.add('base-renderer__list-title')
    rowEl.appendChild(title)

    const metadata = document.createElement('div')
    metadata.className = 'base-renderer__list-metadata'
    for (const property of properties.slice(1)) {
      const value = displayBaseValue(getBaseProperty(row, property))
      if (!value) continue
      const item = document.createElement('span')
      item.className = 'base-renderer__list-property'
      const label = document.createElement('span')
      label.className = 'base-renderer__property-label'
      label.textContent = `${displayPropertyName(property, config)}:`
      const text = document.createElement('span')
      text.textContent = value
      item.append(label, text)
      metadata.appendChild(item)
    }
    if (metadata.childElementCount > 0) rowEl.appendChild(metadata)
    list.appendChild(rowEl)
  }
  return list
}

function createTable(
  result: BaseQueryResult,
  config: BaseConfig,
  openFile: BaseRendererOptions['openFile'],
): HTMLElement {
  const wrapper = document.createElement('div')
  wrapper.className = 'base-renderer__table-wrap'
  const table = document.createElement('table')
  table.className = 'base-renderer__table'
  const properties = visibleProperties(result)

  const thead = table.createTHead()
  const headerRow = thead.insertRow()
  for (const property of properties) {
    const th = document.createElement('th')
    th.scope = 'col'
    th.textContent = displayPropertyName(property, config)
    headerRow.appendChild(th)
  }

  const tbody = table.createTBody()
  for (const row of result.rows) {
    const tr = tbody.insertRow()
    properties.forEach((property, index) => {
      const td = tr.insertCell()
      const value = displayBaseValue(getBaseProperty(row, property))
      if (index === 0 || property === 'file.name' || property === 'file.path') {
        td.appendChild(createFileButton(value || row.file.name, row, openFile))
      } else {
        td.textContent = value
      }
    })
  }
  if (Object.keys(result.summaries).length > 0) {
    const tfoot = table.createTFoot()
    const summaryRow = tfoot.insertRow()
    properties.forEach((property, index) => {
      const td = summaryRow.insertCell()
      const value = result.summaries[property]
      if (value === undefined) return
      const summaryName = result.view.summaries[property]
      td.textContent = `${summaryName}: ${value}`
      if (index === 0) td.className = 'base-renderer__summary'
    })
  }
  wrapper.appendChild(table)
  return wrapper
}

function visibleProperties(result: BaseQueryResult): string[] {
  return result.view.order.length > 0
    ? result.view.order
    : ['file.name']
}

function createFileButton(
  label: string,
  row: BaseRow,
  openFile: BaseRendererOptions['openFile'],
): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'base-renderer__file'
  button.textContent = label
  button.title = row.file.path
  button.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    void openFile(row.file.path)
  })
  return button
}

function createMessage(message: string, error = false): HTMLElement {
  const element = document.createElement('div')
  element.className = error
    ? 'base-renderer__message base-renderer__message--error'
    : 'base-renderer__message'
  element.textContent = message
  return element
}

function findViewIndex(config: BaseConfig, name: string | undefined): number {
  if (!name) return 0
  const index = config.views.findIndex((view) => view.name === name)
  return index < 0 ? 0 : index
}
