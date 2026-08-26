import type { MetadataCache } from '../../../metadata/metadataCache.ts'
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
}

export function renderBase(
  container: HTMLElement,
  options: BaseRendererOptions,
): void {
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

  const renderRows = () => {
    body.replaceChildren()
    const result = queryBase(config, options.metadata, viewIndex, search)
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
    if (result.view.type === 'table') {
      body.appendChild(createTable(result, config, options.openFile))
      return
    }
    body.appendChild(createList(result, config, options.openFile))
  }

  viewSelect.addEventListener('change', () => {
    viewIndex = Number(viewSelect.value)
    const view = config.views[viewIndex]
    if (view) options.onViewChange?.(view.name)
    renderRows()
  })
  searchInput.addEventListener('input', () => {
    search = searchInput.value
    renderRows()
  })
  renderRows()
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
