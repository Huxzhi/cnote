/**
 * cnote-cm6 client half. Registers Markdown views on the cnoteWorkspace
 * service; the workspace package owns tabs, panes and drag behavior.
 */
// @ts-nocheck
import * as React from 'react'
import { CM6Editor } from './preview.ts'

const h = React.createElement

function MarkdownEditorView({ file, content, active, actions }) {
  if (!file) return h('div', { className: 'cnote-empty' }, 'No Markdown document.')
  return h(CM6Editor, {
    content,
    file,
    editable: true,
    visible: active !== false,
    onChange: (value) => actions.setContent(value),
    onSave: (value) => {
      if (typeof value === 'string') actions.setContent(value)
      void actions.save()
    },
    onOpen: (path) => void actions.openFile(path),
  })
}

function MarkdownPreviewView({ file, content, active, actions }) {
  if (!file) return h('div', { className: 'cnote-empty' }, 'No Markdown document.')
  return h(CM6Editor, {
    content,
    file,
    editable: false,
    visible: active !== false,
    onOpen: (path) => void actions.openFile(path),
  })
}

function isMarkdown(file) {
  if (!file || file.metadata?.attachment) return false
  return /\.(?:md|markdown|mdx)$/i.test(file.path)
}

export default {
  apply(ctx) {
    const register = (workspace) => {
      if (!workspace || typeof workspace.registerView !== 'function') return
      const disposers = [
        workspace.registerView({
          id: 'cnote.markdown',
          title: 'CM6',
          match: (file) => (isMarkdown(file) ? 100 : 0),
          component: MarkdownEditorView,
        }),
        workspace.registerView({
          id: 'cnote.preview',
          title: 'Preview',
          match: (file) => (isMarkdown(file) ? 90 : 0),
          component: MarkdownPreviewView,
        }),
      ]
      ctx.effect(() => () => {
        for (const dispose of disposers) {
          if (typeof dispose === 'function') dispose()
        }
      }, 'cnote-cm6: views')
    }
    if (typeof ctx.inject === 'function') {
      ctx.inject(['cnoteWorkspace'], (serviceCtx) => {
        register(serviceCtx.get ? serviceCtx.get('cnoteWorkspace') : undefined)
      })
    } else {
      register(ctx.get ? ctx.get('cnoteWorkspace') : undefined)
    }
  },
}
