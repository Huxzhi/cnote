import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from '@codemirror/view'
import { EditorSelection, Facet, RangeSetBuilder, StateField } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import { frontmatterStateField } from '../../../../lib/cm6/frontmatterState.ts'

export interface FrontmatterSuggestions {
  getKeys: () => readonly string[]
  getValues: (key: string) => readonly string[]
}

export const frontmatterSuggestions = Facet.define<FrontmatterSuggestions, FrontmatterSuggestions>({
  combine: values => values[0] ?? { getKeys: () => [], getValues: () => [] },
})

const updateFrontmatterDOM = new WeakMap<HTMLElement, (widget: FrontmatterWidget) => boolean>()

class FrontmatterWidget extends WidgetType {
  yaml: string
  yamlFrom: number
  yamlTo: number
  fields: Record<string, unknown>

  constructor(
    yaml: string,
    yamlFrom: number,
    yamlTo: number,
    fields: Record<string, unknown>,
  ) {
    super()
    this.yaml = yaml
    this.yamlFrom = yamlFrom
    this.yamlTo = yamlTo
    this.fields = fields
  }

  eq(other: FrontmatterWidget) {
    return other.yaml === this.yaml &&
      other.yamlFrom === this.yamlFrom &&
      other.yamlTo === this.yamlTo
  }

  updateDOM(dom: HTMLElement): boolean {
    return updateFrontmatterDOM.get(dom)?.(this) ?? false
  }

  toDOM(view: EditorView): HTMLElement {
    const block = document.createElement('div')
    block.className = 'cm-frontmatter-block'
    const wrapper = document.createElement('div')
    wrapper.className = 'cm-frontmatter-widget'
    block.appendChild(wrapper)

    const fields: Array<{ keyInput: HTMLInputElement; valueInput: HTMLInputElement; isArray: boolean }> = []

    const dispatch = () => {
      const pairs: string[] = []
      for (const f of fields) {
        const k = f.keyInput.value.trim()
        const v = f.valueInput.value
        if (!k) continue
        if (f.isArray) {
          const items = v.split(',').map(s => s.trim()).filter(Boolean)
          pairs.push(
            items.length === 0
              ? `${k}: []`
              : `${k}:\n${items.map(i => `  - ${i}`).join('\n')}`,
          )
        } else {
          pairs.push(`${k}: ${v === '' ? '""' : v}`)
        }
      }
      const newYaml = pairs.join('\n') + '\n'
      if (newYaml !== this.yaml) {
        view.dispatch({ changes: { from: this.yamlFrom, to: this.yamlTo, insert: newYaml } })
      }
    }

    const addRow = (key = '', val = '', isArray = false): HTMLInputElement => {
      const row = document.createElement('div')
      row.className = 'cm-frontmatter-row'

      const keyInput = document.createElement('input')
      keyInput.type = 'text'
      keyInput.className = 'cm-frontmatter-key cm-frontmatter-key-input'
      keyInput.value = key
      keyInput.placeholder = 'property'

      const valueInput = document.createElement('input')
      valueInput.type = 'text'
      valueInput.className = 'cm-frontmatter-value'
      valueInput.value = val
      valueInput.placeholder = 'value'

      const suggestions = view.state.facet(frontmatterSuggestions)
      const attachSuggestions = (input: HTMLInputElement, getOptions: () => readonly string[]) => {
        const list = document.createElement('datalist')
        list.id = `frontmatter-${crypto.randomUUID()}`
        input.setAttribute('list', list.id)
        input.autocomplete = 'off'
        const refresh = () => {
          const query = input.value.toLocaleLowerCase()
          const options = [...new Set(getOptions())]
            .filter(value => value.toLocaleLowerCase().includes(query)).slice(0, 100)
          list.replaceChildren(...options.map(value => {
            const option = document.createElement('option')
            option.value = value
            return option
          }))
        }
        input.addEventListener('focus', refresh)
        input.addEventListener('input', refresh)
        row.appendChild(list)
      }
      attachSuggestions(keyInput, () => suggestions.getKeys().filter(candidate =>
        !fields.some(field => field.keyInput !== keyInput && field.keyInput.value.trim() === candidate)))
      attachSuggestions(valueInput, () => {
        const values = suggestions.getValues(keyInput.value.trim())
        if (!isArray) return values
        const comma = valueInput.value.lastIndexOf(',')
        const prefix = comma < 0 ? '' : `${valueInput.value.slice(0, comma + 1)} `
        const selected = new Set(prefix.split(',').map(value => value.trim()))
        return values.filter(value => !selected.has(value)).map(value => prefix + value)
      })

      fields.push({ keyInput, valueInput, isArray })
      keyInput.addEventListener('blur', dispatch)
      valueInput.addEventListener('blur', dispatch)

      row.appendChild(keyInput)
      row.appendChild(valueInput)
      wrapper.insertBefore(row, addBtn)
      return keyInput
    }

    const addBtn = document.createElement('button')
    addBtn.className = 'cm-frontmatter-add-btn'
    addBtn.textContent = '+ Add property'
    addBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      addRow().focus()
    })
    wrapper.appendChild(addBtn)

    for (const [key, value] of Object.entries(this.fields)) {
      const isArray = Array.isArray(value)
      addRow(
        key,
        isArray ? (value as unknown[]).join(', ') : String(value ?? ''),
        isArray,
      )
    }

    updateFrontmatterDOM.set(block, next => {
      const entries = Object.entries(next.fields)
      if (entries.length !== fields.length || entries.some(([key, value], index) =>
        fields[index].keyInput.value !== key || fields[index].isArray !== Array.isArray(value))) return false
      entries.forEach(([, value], index) => {
        const input = fields[index].valueInput
        const text = Array.isArray(value) ? value.join(', ') : String(value ?? '')
        if (input !== block.ownerDocument.activeElement && input.value !== text) input.value = text
      })
      // Existing blur handlers must use the latest YAML and offsets after DOM reuse.
      this.yaml = next.yaml
      this.yamlFrom = next.yamlFrom
      this.yamlTo = next.yamlTo
      this.fields = next.fields
      return true
    })
    return block
  }
}

class AddFrontmatterWidget extends WidgetType {
  eq() { return true }

  toDOM(view: EditorView): HTMLElement {
    const block = document.createElement('div')
    block.className = 'cm-add-frontmatter-block'
    const btn = document.createElement('button')
    btn.className = 'cm-frontmatter-add-btn cm-add-frontmatter-btn'
    btn.textContent = '+ Add property'
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      const insert = '---\n\n---\n'
      view.dispatch({
        changes: { from: 0, to: 0, insert },
        selection: EditorSelection.cursor(insert.length),
      })
    })
    block.appendChild(btn)
    return block
  }
}

function buildFrontmatterDecos(state: EditorState): DecorationSet {
  const frontmatter = state.field(frontmatterStateField)
  const fm = frontmatter.range
  if (!fm) {
    const builder = new RangeSetBuilder<Decoration>()
    builder.add(0, 0, Decoration.widget({ widget: new AddFrontmatterWidget(), block: true, side: -1 }))
    return builder.finish()
  }

  const { from: selFrom, to: selTo } = state.selection.main
  if (selFrom < fm.blockTo && selTo >= fm.blockFrom) return Decoration.none

  const builder = new RangeSetBuilder<Decoration>()
  builder.add(
    fm.blockFrom,
    fm.blockTo,
    Decoration.replace({
      widget: new FrontmatterWidget(
        frontmatter.yaml,
        fm.yamlFrom,
        fm.yamlTo,
        frontmatter.fields,
      ),
      block: true,
    }),
  )
  return builder.finish()
}

export const frontmatterField = StateField.define<DecorationSet>({
  create(state) { return buildFrontmatterDecos(state) },
  update(decos, tr) {
    if (tr.docChanged || tr.state.selection.main.head !== tr.startState.selection.main.head) {
      return buildFrontmatterDecos(tr.state)
    }
    return decos.map(tr.changes)
  },
  provide: f => EditorView.decorations.from(f),
})
