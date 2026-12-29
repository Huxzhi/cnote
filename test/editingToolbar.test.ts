import assert from 'node:assert/strict'
import { test } from 'node:test'
import { history, redoDepth, undoDepth } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import { EditorSelection, EditorState } from '@codemirror/state'
import { App } from '../src/App.ts'
import { COLOR_CHOICES } from '../src/lib/cm6/colorPrefix.ts'
import { frontmatterStateField } from '../src/lib/cm6/frontmatterState.ts'
import { markdownSyntaxExtension } from '../src/lib/cm6/parseMetadataMarkdown.ts'
import { MarkdownEditorPlugin } from '../src/plugins/core/editor/markdownEditor.ts'
import { MarkdownEditorExtensionRegistry } from '../src/plugins/core/editor/cm6/extensionRegistry.ts'
import register from '../src/plugins/editing-toolbar/plugin.ts'
import { EditingToolbarPlugin } from '../src/plugins/editing-toolbar/editingToolbarPlugin.ts'
import { normalizeToolbarData } from '../src/plugins/editing-toolbar/editingToolbarData.ts'
import {
  activeFormats, runToolbarAction, toolbarChanges,
} from '../src/plugins/editing-toolbar/editingToolbarCommands.ts'
import { TestOpfsVault } from './support/opfs.ts'

function editor(doc, anchor = 0, head = doc.length) {
  return EditorState.create({
    doc, selection: { anchor, head },
    extensions: [markdownSyntaxExtension, history(), EditorState.allowMultipleSelections.of(true)],
  })
}
function apply(state, action, color?) {
  return state.update(toolbarChanges(state, action, color)).state
}
function selected(state) {
  return state.selection.ranges.map(r => state.sliceDoc(r.from, r.to))
}

test('single, double and triple emphasis keep independent active states and toggle at a selection or caret', () => {
  for (const [doc, bold, italic, afterBold, afterItalic] of [
    ['**bold**', true, false, 'bold', '***bold***'],
    ['*italic*', false, true, '***italic***', 'italic'],
    ['***both***', true, true, '*both*', '**both**'],
  ]) {
    const from = doc.search(/[a-z]/)
    for (const state of [editor(doc), editor(doc, from, doc.length - from)]) {
      assert.equal(activeFormats(state).has('bold'), bold)
      assert.equal(activeFormats(state).has('italic'), italic)
      assert.equal(apply(state, 'bold').doc.toString(), afterBold)
      assert.equal(apply(state, 'italic').doc.toString(), afterItalic)
    }
    const caret = editor(doc, from + 1, from + 1)
    assert.equal(activeFormats(caret).has('bold'), bold)
    assert.equal(activeFormats(caret).has('italic'), italic)
    assert.equal(apply(caret, 'clear-formatting').selection.main.head, 1)
  }
  assert.equal(activeFormats(editor('**bold**', 1, 1)).has('italic'), false)
  assert.equal(activeFormats(editor('**a** and **b**')).has('bold'), false)
  assert.equal(activeFormats(editor('`**literal**`', 3, 4)).has('bold'), false)
})

test('inline toggles preserve reversed selections and empty placeholders', () => {
  const both = apply(apply(editor(''), 'bold'), 'italic')
  assert.equal(apply(both, 'italic').doc.toString(), '****')
  assert.equal(apply(both, 'bold').doc.toString(), '**')
  const trimmed = apply(editor(' word '), 'bold')
  assert.equal(trimmed.doc.toString(), ' **word** ')
  assert.deepEqual(selected(trimmed), ['word'])
  for (const [action, mark] of [
    ['bold', '**'], ['italic', '*'], ['inline-code', '`'], ['strikethrough', '~~'], ['highlight', '=='],
  ]) {
    const wrapped = apply(editor('text', 4, 0), action)
    assert.equal(wrapped.doc.toString(), mark + 'text' + mark)
    assert.deepEqual(selected(wrapped), ['text'])
    assert.equal(wrapped.selection.main.head, mark.length)
    assert.ok(activeFormats(wrapped).has(action))
    assert.equal(apply(wrapped, action).doc.toString(), 'text')
    const empty = apply(editor(''), action)
    assert.equal(empty.selection.main.head, mark.length)
    assert.equal(apply(empty, action).doc.toString(), '')
  }
})

test('six highlight colors replace only the color, clear cleanly, and match colored bold', () => {
  for (const { emoji } of COLOR_CHOICES) {
    const highlighted = apply(editor('词'), 'highlight', emoji)
    assert.equal(highlighted.doc.toString(), '==' + emoji + '词==')
    assert.ok(activeFormats(highlighted).has('highlight'))
    assert.equal(apply(highlighted, 'highlight').doc.toString(), '词')
    assert.equal(apply(highlighted, 'highlight', '').doc.toString(), '==词==')
    assert.equal(apply(highlighted, 'highlight', 'clear').doc.toString(), '词')
    const changed = apply(highlighted, 'highlight', '🔵')
    assert.equal(changed.doc.toString(), '==🔵词==')
    assert.deepEqual(selected(changed), ['词'])
    const colored = editor('**' + emoji + '词**', 4, 5)
    assert.ok(activeFormats(colored).has('bold'))
    assert.equal(apply(colored, 'bold').doc.toString(), '词')
    const inserted = apply(editor('词'), 'bold', emoji)
    assert.equal(inserted.doc.toString(), colored.doc.toString())
    assert.equal(apply(inserted, 'bold', '').doc.toString(), '**词**')
    assert.equal(apply(inserted, 'bold', 'clear').doc.toString(), '词')
  }
  assert.equal(apply(editor('ordinary'), 'highlight', 'clear').doc.toString(), 'ordinary')
})

test('clear formatting unwraps inline syntax and labels without touching plain text or unrelated spans', () => {
  const source = '***a*** **🔴b** __c__ *d* _e_ ~~f~~ ==🟢g== `h` [i](https://x) [[j|k]] [[l]] [[m|]]'
  assert.equal(apply(editor(source), 'clear-formatting').doc.toString(), 'a b c d e f g h i k l m')
  const state = editor('  > **one** and *two*', 7, 7)
  const clear = apply(state, 'clear-formatting')
  assert.equal(clear.doc.toString(), '  one and *two*')
  assert.equal(clear.selection.main.head, 3)
  assert.equal(apply(editor('snake_case and a_b_c'), 'clear-formatting').doc.toString(), 'snake_case and a_b_c')
})

test('heading, quote, bullet, numbered and task markers are mutually exclusive and preserve indentation', () => {
  for (const [action, prefix] of [
    ...Array.from({ length: 6 }, (_, i) => ['heading-' + (i + 1), '#'.repeat(i + 1) + ' ']),
    ['quote', '> '], ['bullet-list', '- '], ['ordered-list', '1. '], ['task-list', '- [ ] '],
  ]) {
    const formatted = apply(editor('  text\n\tmore'), action)
    assert.equal(formatted.doc.toString(), '  ' + prefix + 'text\n\t' + prefix + 'more')
    assert.ok(activeFormats(apply(editor('  text'), action)).has(action))
    assert.equal(apply(formatted, action).doc.toString(), '  text\n\tmore')
    assert.equal(apply(formatted, 'paragraph').doc.toString(), '  text\n\tmore')
  }
  for (const status of [' ', 'x', '/', '-', '>', '<']) {
    const task = editor('\t- [' + status + '] text')
    assert.ok(activeFormats(editor('  - [' + status + '] text')).has('task-list'))
    assert.equal(apply(task, 'task-list').doc.toString(), '\ttext')
    assert.equal(apply(task, 'quote').doc.toString(), '\t> text')
  }
  assert.equal(apply(editor('  10. task'), 'ordered-list').doc.toString(), '  task')
  assert.equal(apply(editor('a\nb', 0, 2), 'heading-1').doc.toString(), '# a\nb')
})

test('code and frontmatter never activate Markdown controls', () => {
  const content = '# comment\n- item\ntitle: **not bold**'
  for (const doc of [
    '```python\n' + content + '\n```\n# real',
    '---\n' + content + '\n---\n# real',
    content.split('\n').map(line => '    ' + line).join('\n') + '\n\n# real',
  ]) {
    for (const extensions of [[markdownSyntaxExtension], [markdownSyntaxExtension, frontmatterStateField]]) {
      const state = EditorState.create({ doc, extensions })
      for (const word of ['comment', 'item', 'not bold']) {
        const anchor = doc.indexOf(word)
        assert.equal(activeFormats(state.update({ selection: { anchor } }).state).size, 0, word)
      }
      assert.ok(activeFormats(state.update({ selection: { anchor: doc.length } }).state).has('heading-1'))
    }
  }
})

test('divider is a horizontal rule and leaves the caret on the following line', () => {
  for (const [doc, pos, expected] of [
    ['Alpha', 5, 'Alpha\n\n---\n'],
    ['Alpha\n', 6, 'Alpha\n\n---\n'],
    ['', 0, '---\n'],
    ['ab', 1, 'a\n\n---\nb'],
    ['Alpha\n\n', 7, 'Alpha\n\n---\n'],
  ]) {
    const state = apply(editor(doc, pos, pos), 'divider')
    assert.equal(state.doc.toString(), expected)
    assert.equal(state.selection.main.head, expected.indexOf('---') + 4)
    for (const result of [state, state.update(state.replaceSelection('x')).state]) {
      const tree = syntaxTree(result)
      assert.ok(tree.topNode.getChild('HorizontalRule'), tree.toString())
      assert.equal(tree.topNode.getChild('SetextHeading2'), null)
    }
  }
})

test('link placeholders, wikilinks, embeds, math and clean block boundaries', () => {
  for (const url of ['https://cnote.test/path', 'http://test']) {
    const linked = apply(editor(url), 'link')
    assert.equal(linked.doc.toString(), '[](' + url + ')')
    assert.equal(linked.selection.main.head, 1)
  }
  const label = apply(editor('note'), 'link')
  assert.deepEqual(selected(label), ['url'])
  assert.equal(label.doc.toString(), '[note](url)')
  for (const [action, expected, caret] of [
    ['link', '[](url)', 1], ['wikilink', '[[]]', 2], ['embed', '![[]]', 3], ['math', '$$', 1],
    ['code-block', '```\n\n```', 4],
  ]) {
    const inserted = apply(editor(''), action)
    assert.equal(inserted.doc.toString(), expected)
    assert.equal(inserted.selection.main.head, caret)
  }
  for (const [action, expected] of [
    ['embed', '![[note]]'], ['wikilink', '[[note]]'], ['math', '$note$'],
    ['code-block', '\n```\nnote\n```\n'], ['callout', '\n> [!note]\n> note\n'],
  ]) assert.equal(apply(editor('anoteb', 1, 5), action).doc.toString(), 'a' + expected + 'b')
  assert.equal(apply(editor('x\ny'), 'math').doc.toString(), '$$\nx\ny\n$$')
  assert.equal(apply(editor(''), 'callout').doc.toString(), '> [!note]\n> 内容')
  assert.equal(apply(editor('ab', 1, 1), 'table').doc.toString(), 'a\n| 列 1 | 列 2 |\n| --- | --- |\n|  |  |\nb')
})

test('multi-range edits compose, shared lines change once and a whole operation undoes together', () => {
  let state = editor('one two').update({ selection: EditorSelection.create([
    EditorSelection.range(0, 3), EditorSelection.range(4, 7),
  ], 1) }).state
  assert.equal(apply(state, 'quote').doc.toString(), '> one two')
  const view = {
    get state() { return state },
    dispatch(tr) { state = state.update(tr).state },
    focus() {},
  }
  runToolbarAction(view, 'bold')
  assert.equal(state.doc.toString(), '**one** **two**')
  assert.deepEqual(selected(state), ['one', 'two'])
  assert.equal(state.selection.mainIndex, 1)
  assert.equal(undoDepth(state), 1)
  runToolbarAction(view, 'undo')
  assert.equal(state.doc.toString(), 'one two')
  assert.equal(redoDepth(state), 1)
  runToolbarAction(view, 'redo')
  assert.equal(state.doc.toString(), '**one** **two**')
  runToolbarAction(view, 'indent')
  assert.equal(state.doc.toString(), '  **one** **two**')
  runToolbarAction(view, 'outdent')
  assert.equal(state.doc.toString(), '**one** **two**')
})

test('optional toolbar registers only main editors and persists normalized settings across disable and enable', async t => {
  globalThis.document ??= { createElement: () => ({}) }
  const app = new App(null, new TestOpfsVault())
  app.registerPlugin(MarkdownEditorPlugin, { core: true, order: 10 })
  register(app)
  await app.start({ condition: 'opfs' })
  t.after(() => app.close())
  const id = 'editing-toolbar'
  const manager = app.pluginManager
  assert.ok(manager.isEnabled(id))
  assert.deepEqual(EditingToolbarPlugin.manifest.dependencies, { 'markdown-editor': '^1.0.0' })
  const tab = () => app.settings.listSettingTabs().find(tab => tab.id === id)
  assert.equal(tab().name, '编辑工具栏')
  assert.equal(app.commands.isCommandAvailable(id + ':highlight'), false)
  assert.deepEqual(normalizeToolbarData({ position: 5, visible: 0, overflowMode: [], hiddenGroups: 'inline' }),
    { visible: true, position: 'top', overflowMode: 'overflow', hiddenGroups: [] })
  const plugin = tab().plugin
  await Promise.all([
    plugin.update({ position: 'following' }),
    plugin.update({ overflowMode: 'wrap', hiddenGroups: ['history', 'unknown', 'history'] }),
  ])
  const saved = { visible: true, position: 'following', overflowMode: 'wrap', hiddenGroups: ['history'] }
  assert.deepEqual(await app.readPluginData(id), saved)
  await manager.disable(id)
  assert.equal(tab(), undefined)
  assert.ok(!app.commands.listCommands().some(cmd => cmd.id.startsWith(id + ':')))
  const registry = new MarkdownEditorExtensionRegistry()
  const api = app.getPluginApi('markdown-editor')
  api.registerExtension = registry.registerExtension.bind(registry)
  await manager.enable(id)
  assert.deepEqual(tab().plugin.data, saved)
  const [registration] = registry.listExtensions('main')
  assert.equal(registration.id, 'editing-toolbar:toolbar')
  assert.equal(registration.order, 40)
  assert.deepEqual(registry.listExtensions('embed'), [])
  assert.deepEqual(registration.factory({ scope: 'main', previewOnly: true }), [])
  assert.deepEqual(registration.factory({ scope: 'embed', previewOnly: false }), [])
  await manager.disable(id)
  assert.deepEqual(registry.listExtensions(), [])
})
