import { parseDocument } from 'yaml'
import type { BaseFilter } from './baseQuery.ts'

/** Change only filters; preserve other view options and YAML comments. */
export function writeBaseFilters(source: string, global: BaseFilter | undefined,
  local: BaseFilter | undefined, viewIndex: number): string {
  const doc = parseDocument(source.trim() ? source : '{}')
  if (doc.errors.length) throw new Error(doc.errors[0].message)
  const set = (path: (string | number)[], value: BaseFilter | undefined) => {
    if (value === undefined) doc.deleteIn(path)
    else doc.setIn(path, doc.createNode(value))
  }
  set(['filters'], global)
  if (local !== undefined && !doc.hasIn(['views', viewIndex])) {
    doc.setIn(['views'], doc.createNode([{ type: 'list', name: 'List', order: ['file.name'] }]))
  }
  if (doc.hasIn(['views', viewIndex])) set(['views', viewIndex, 'filters'], local)
  return doc.toString()
}

type Group = 'and' | 'or' | 'not'
const operators = ['==', '!=', '>', '>=', '<', '<=', 'contains', 'startsWith', 'endsWith', 'isEmpty', 'hasTag', 'inFolder']

export function createBaseFilterEditor(options: {
  global?: BaseFilter
  local?: BaseFilter
  properties: string[]
  apply: (global: BaseFilter | undefined, local: BaseFilter | undefined) => void
  cancel: () => void
}): HTMLElement {
  const panel = document.createElement('div')
  panel.className = 'base-filter-editor'
  panel.setAttribute('aria-label', '过滤条件编辑器')
  const drafts = structuredClone([options.global, options.local])
  let scope = 1
  const scopeSelect = select('过滤范围', [['1', '当前视图'], ['0', '所有视图']], '1')
  const tree = document.createElement('div')
  const error = document.createElement('div')
  error.setAttribute('role', 'alert')
  error.className = 'base-renderer__message--error'
  const hint = document.createElement('p')
  hint.textContent = '所有视图与当前视图的条件同时生效。属性示例：note.type；复杂公式可用表达式编辑。'
  const render = () => {
    tree.replaceChildren()
    const root = drafts[scope]
    if (root === undefined) tree.append(button('添加条件', () => {
      drafts[scope] = { and: ['note.type == "project"'] }; render()
    }))
    else {
      tree.append(node(root, (value, redraw = true) => { drafts[scope] = value; if (redraw) render() }))
      if (typeof root === 'string') tree.append(button('添加并列条件', () => {
        drafts[scope] = { and: [drafts[scope]!, 'note.type == "project"'] }; render()
      }))
    }
  }
  scopeSelect.onchange = () => {
    if (!form.reportValidity()) { scopeSelect.value = String(scope); return }
    scope = Number(scopeSelect.value); render()
  }
  const actions = document.createElement('div')
  actions.className = 'base-filter-editor__actions'
  actions.append(button('应用过滤', () => {
    try {
      if (!validate()) return
      options.apply(drafts[0], drafts[1])
    } catch (cause) { error.textContent = cause instanceof Error ? cause.message : String(cause) }
  }), button('取消', options.cancel))
  // A form gives required fields native validation without submitting the page.
  const form = document.createElement('form')
  form.onsubmit = event => event.preventDefault()
  form.append(scopeSelect, hint, tree, error, actions)
  panel.append(form)
  // Validate both scopes when applying, including drafts hidden by the scope selector.
  const validate = () => {
    const check = (filter: BaseFilter | undefined): boolean => filter === undefined ||
      (typeof filter === 'string' ? filter.trim().length > 0 :
        Object.values(filter)[0].every((child: BaseFilter) => check(child)))
    if (!drafts.every(check)) throw new Error('过滤表达式不能为空')
    return form.reportValidity()
  }
  render()
  return panel

  function node(filter: BaseFilter, change: (value: BaseFilter | undefined, redraw?: boolean) => void): HTMLElement {
    const row = document.createElement('div')
    row.className = 'base-filter-editor__node'
    if (typeof filter !== 'string') {
      row.classList.add('base-filter-editor__group')
      const kind = Object.keys(filter)[0] as Group
      const children = Object.values(filter)[0] as BaseFilter[]
      const mode = select('条件组合', [['and', '全部满足（AND）'], ['or', '任一满足（OR）'], ['not', '全部排除（NOT）']], kind)
      mode.onchange = () => change({ [mode.value]: children } as BaseFilter)
      row.append(mode, button('删除组', () => change(undefined)))
      children.forEach((child, index) => row.append(node(child, (value, redraw = true) => {
        if (value === undefined) children.splice(index, 1)
        else children[index] = value
        change({ [kind]: children } as BaseFilter, redraw)
      })))
      row.append(button('添加条件', () => {
        children.push('note.type == "project"'); change({ [kind]: children } as BaseFilter)
      }), button('添加条件组', () => {
        children.push({ or: ['note.type == "project"'] }); change({ [kind]: children } as BaseFilter)
      }))
      return row
    }
    // Unrecognized expressions stay intact instead of being approximated or discarded.
    row.classList.add('base-filter-editor__condition')
    const parsed = parseSimpleCondition(filter)
    const input = document.createElement('input')
    input.setAttribute('aria-label', '过滤表达式')
    input.value = filter
    input.required = true
    input.oninput = () => update(input.value)
    let expression = filter
    function update(value: string) {
      expression = value
      change(value, false)
    }
    if (!parsed) row.append(input)
    else {
      const property = document.createElement('input')
      property.setAttribute('aria-label', '属性')
      property.value = parsed.property
      property.required = true
      const suggestions = document.createElement('datalist')
      suggestions.id = `base-properties-${++listId}`
      for (const name of options.properties) {
        const option = document.createElement('option'); option.value = name; suggestions.append(option)
      }
      property.setAttribute('list', suggestions.id)
      const operator = select('比较方式', operators.map(value => [value, ({ contains: '包含', startsWith: '开头是', endsWith: '结尾是', isEmpty: '为空', hasTag: '有标签', inFolder: '位于文件夹' } as Record<string, string>)[value] ?? value]), parsed.operator)
      const type = select('值类型', [['string', '文本'], ['number', '数字'], ['boolean', '布尔值']], parsed.type)
      const value = document.createElement('input')
      value.setAttribute('aria-label', '条件值')
      value.value = parsed.value
      const sync = () => {
        if (operator.value === 'hasTag' || operator.value === 'inFolder') {
          property.value = 'file'
          type.value = 'string'
        }
        value.hidden = type.hidden = operator.value === 'isEmpty'
        const literal = type.value === 'string' ? JSON.stringify(value.value) : value.value
        value.setCustomValidity(operator.value === 'isEmpty' ? '' : type.value === 'number' && !/^-?\d+(?:\.\d+)?$/.test(value.value) ? '请输入数字' :
          type.value === 'boolean' && !['true', 'false'].includes(value.value) ? '请输入 true 或 false' : '')
        property.setCustomValidity(/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(property.value) ? '' : '请输入属性名，例如 note.type')
        update(operators.indexOf(operator.value) < 6 ? `${property.value} ${operator.value} ${literal}` :
          `${property.value}.${operator.value}(${operator.value === 'isEmpty' ? '' : literal})`)
      }
      property.oninput = value.oninput = sync
      operator.onchange = type.onchange = sync
      row.append(property, suggestions, operator, type, value, button('表达式', () => {
        input.value = expression
        row.replaceChildren(input, button('删除条件', () => change(undefined)))
      }))
      value.hidden = type.hidden = parsed.operator === 'isEmpty'
    }
    row.append(button('删除条件', () => change(undefined)))
    return row
  }
}

let listId = 0
export function parseSimpleCondition(expression: string): { property: string; operator: string; type: string; value: string } | null {
  const method = /^([\p{L}_][\p{L}\p{N}_.]*)\.(contains|startsWith|endsWith|isEmpty|hasTag|inFolder)\((.*)\)$/u.exec(expression)
  if (method) {
    if (method[2] === 'isEmpty' && method[3] === '') return { property: method[1], operator: method[2], type: 'string', value: '' }
    const argument = parseSimpleCondition(`value == ${method[3]}`)
    return argument ? { ...argument, property: method[1], operator: method[2] } : null
  }
  const match = /^([\p{L}_][\p{L}\p{N}_.]*)\s*(==|!=|>=|<=|>|<)\s*("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|true|false)$/u.exec(expression)
  if (!match) return null
  try {
    const value: unknown = JSON.parse(match[3])
    return { property: match[1], operator: match[2], type: typeof value, value: String(value) }
  } catch { return null }
}

function button(label: string, action: () => void): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'; element.textContent = label; element.onclick = action
  element.className = label === '应用过滤' ? 'base-filter-editor__primary'
    : label.startsWith('删除') ? 'base-filter-editor__remove'
    : label.startsWith('添加') ? 'base-filter-editor__add' : 'base-filter-editor__secondary'
  return element
}
function select(label: string, choices: string[][], value: string): HTMLSelectElement {
  const element = document.createElement('select')
  element.setAttribute('aria-label', label)
  for (const [key, text] of choices) {
    const option = document.createElement('option'); option.value = key; option.textContent = text; element.append(option)
  }
  element.value = value
  return element
}
