import { isMap, isSeq, parseDocument } from 'yaml'
import { parseBaseConfig } from './baseQuery.ts'

export function appendBaseView(source: string, name: string, type: 'table' | 'list'): string {
  name = name.trim()
  if (!name) throw new Error('请输入视图名称')
  const parsed = parseBaseConfig(source)
  if (!parsed.config) throw new Error(parsed.error ?? 'Base 配置无效')
  if (parsed.config.views.some(view => view.name === name)) throw new Error('视图名称已存在')
  const doc = parseDocument(source.trim() ? source : '{}')
  if (!isMap(doc.contents)) throw new Error('Base 配置必须是对象')
  let views = doc.get('views')
  if (views !== undefined && !isSeq(views)) throw new Error('views 必须是列表，请先检查 YAML 配置')
  if (!views || (isSeq(views) && views.items.length === 0)) {
    // Preserve the implicit default view when creating the first explicit view.
    views = doc.createNode([{ type: 'list', name: 'List', order: ['file.name'] }])
    doc.set('views', views)
  }
  if (!isSeq(views)) throw new Error('views 必须是列表')
  views.add(doc.createNode({ type, name, order: ['file.name'] }))
  return doc.toString()
}

export function createBaseViewEditor(names: string[], apply: (name: string, type: 'table' | 'list') => void,
  cancel: () => void): HTMLFormElement {
  const form = document.createElement('form')
  form.className = 'base-filter-editor base-view-editor'
  form.setAttribute('aria-label', '添加 Base 视图')
  const heading = document.createElement('strong')
  heading.textContent = '添加视图'
  const name = document.createElement('input')
  name.required = true
  let defaultName = '新视图'
  for (let index = 2; names.includes(defaultName); index++) defaultName = `新视图 ${index}`
  name.value = defaultName
  name.setAttribute('aria-label', '视图名称')
  const type = document.createElement('select')
  type.setAttribute('aria-label', '视图类型')
  for (const [value, text] of [['table', '表格'], ['list', '列表']]) {
    const option = document.createElement('option')
    option.value = value; option.textContent = text; type.append(option)
  }
  const fields = document.createElement('div')
  fields.className = 'base-view-editor__fields'
  for (const [text, control] of [['名称', name], ['布局', type]] as const) {
    const label = document.createElement('label')
    label.append(text, control); fields.append(label)
  }
  const hint = document.createElement('p')
  hint.textContent = '新视图使用所有视图的过滤条件，可再单独设置当前视图的条件。'
  const error = document.createElement('div')
  error.setAttribute('role', 'alert')
  error.className = 'base-renderer__message--error'
  const actions = document.createElement('div')
  actions.className = 'base-filter-editor__actions'
  const submit = document.createElement('button')
  submit.type = 'submit'; submit.textContent = '创建视图'; submit.className = 'base-filter-editor__primary'
  const back = document.createElement('button')
  back.type = 'button'; back.textContent = '取消'; back.onclick = cancel
  actions.append(submit, back)
  form.append(heading, fields, hint, error, actions)
  form.onsubmit = event => {
    event.preventDefault()
    try { apply(name.value, type.value as 'table' | 'list') }
    catch (cause) { error.textContent = cause instanceof Error ? cause.message : String(cause) }
  }
  return form
}
