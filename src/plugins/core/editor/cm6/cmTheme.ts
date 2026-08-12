import { HighlightStyle } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { tags } from '@lezer/highlight'

export const darkTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: 'var(--workspace-main-content)',
      color: 'var(--color-text)',
      minHeight: '100%',
      height: 'auto',
    },
    '.cm-scroller': {
      minHeight: '100%',
      height: 'auto',
      overflowX: 'auto',
      overflowY: 'visible',
    },
    '.cm-content': {
      fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
      fontSize: '14px',
      lineHeight: '1.8',
      padding: '20px 32px',
      caretColor: 'var(--color-accent)',
      width: '100%',
      maxWidth: 'var(--markdown-content-width, 864px)',
      margin: '0 auto',
      boxSizing: 'border-box',
    },
    '.cm-cursor': { borderLeftColor: 'var(--color-accent)', borderLeftWidth: '2px' },
    '.cm-gutters': { display: 'none' },
    '.cm-selectionBackground, ::selection': {
      backgroundColor: 'var(--color-drop-overlay) !important',
    },
    '&.cm-focused .cm-selectionBackground': {
      backgroundColor: 'var(--color-drop-overlay) !important',
    },
    '.cm-line': { padding: '0' },
    '.cm-blockquote': {
      borderLeft: '3px solid var(--color-accent)',
      paddingLeft: '16px',
    },
    '.cm-task-checkbox': {
      cursor: 'pointer',
      verticalAlign: 'middle',
      marginRight: '4px',
      accentColor: 'var(--color-accent)',
    },
    '.cm-wikilink--resolved, .cm-wikilink--resolved *': {
      color: 'var(--color-accent) !important',
      cursor: 'pointer',
    },
    '.cm-wikilink--unresolved, .cm-wikilink--unresolved *': {
      color: 'var(--color-danger) !important',
      cursor: 'text',
    },
    '.cm-wikilink': {
      borderRadius: '4px',
      padding: '1px 4px',
      fontWeight: '500',
    },
    '.cm-mdlink': {
      color: 'var(--color-accent)',
      textDecoration: 'underline',
      textDecorationStyle: 'dotted',
      cursor: 'pointer',
    },
    '.cm-hr-widget': {
      display: 'block',
      height: '1px',
      background: 'var(--color-drop-overlay)',
      backgroundClip: 'content-box',
      border: 'none',
      padding: '11px 0',
      width: '100%',
      boxSizing: 'content-box',
    },
    '.cm-table-widget-wrapper': {
      padding: '8px 0',
    },
    '.cm-table-widget': {
      borderCollapse: 'collapse',
      width: '100%',
      fontSize: '14px',
    },
    '.cm-table-widget th, .cm-table-widget td': {
      border: '1px solid var(--color-border)',
      padding: '4px 12px',
      textAlign: 'left',
      color: 'var(--color-text)',
    },
    '.cm-table-widget thead': {
      background: 'var(--color-surface)',
    },
    '.cm-table-widget thead th': {
      color: 'var(--color-accent)',
      fontWeight: 'bold',
    },
    '.cm-fenced-top': {
      display: 'flex',
      justifyContent: 'flex-end',
      alignItems: 'center',
      padding: '3px 12px',
      borderTop: '1px solid var(--color-border)',
      borderLeft: '1px solid var(--color-border)',
      borderRight: '1px solid var(--color-border)',
      borderRadius: '6px 6px 0 0',
      background: 'var(--color-surface-raised)',
    },
    '.cm-fenced-lang': {
      fontSize: '11px',
      color: 'var(--color-text-muted)',
      fontFamily: "'JetBrains Mono', monospace",
    },
    '.cm-fenced-code-line': {
      borderLeft: '1px solid var(--color-border)',
      borderRight: '1px solid var(--color-border)',
      background: 'var(--color-surface-raised)',
      padding: '0 12px',
    },
    '.cm-fenced-bottom': {
      borderLeft: '1px solid var(--color-border)',
      borderRight: '1px solid var(--color-border)',
      borderBottom: '1px solid var(--color-border)',
      borderRadius: '0 0 6px 6px',
      background: 'var(--color-surface-raised)',
      height: '6px',
      boxSizing: 'content-box',
      // Spacing below the code block as inner padding (not margin) so CM6
      // measures it via offsetHeight, keeping cursor mapping accurate.
      paddingBottom: '6px',
    },
    '.cm-frontmatter-widget': {
      background: 'var(--color-surface-raised)',
      border: '1px solid var(--color-border)',
      borderRadius: '6px',
      // Bottom spacing as inner padding (not margin) so CM6's offsetHeight
      // measures it, keeping cursor mapping accurate below the block.
      padding: '10px 16px 16px',
      display: 'block',
    },
    '.cm-frontmatter-row': {
      display: 'flex',
      alignItems: 'center',
      gap: '12px',
      padding: '3px 0',
    },
    '.cm-frontmatter-key': {
      color: 'var(--color-text-muted)',
      fontSize: '12px',
      width: '110px',
      flexShrink: '0',
    },
    '.cm-frontmatter-key-input': {
      background: 'transparent',
      border: 'none',
      borderBottom: '1px solid transparent',
      outline: 'none',
      padding: '2px 4px',
      fontFamily: 'inherit',
      cursor: 'text',
    },
    '.cm-frontmatter-key-input:hover': {
      borderBottomColor: 'var(--color-border)',
    },
    '.cm-frontmatter-key-input:focus': {
      borderBottomColor: 'var(--color-accent)',
      color: 'var(--color-text)',
    },
    '.cm-frontmatter-value': {
      flex: '1',
      background: 'transparent',
      border: 'none',
      borderBottom: '1px solid transparent',
      color: 'var(--color-text)',
      fontSize: '13px',
      fontFamily: 'inherit',
      padding: '2px 4px',
      outline: 'none',
      lineHeight: '1.4',
    },
    '.cm-frontmatter-value:hover': {
      borderBottomColor: 'var(--color-border)',
    },
    '.cm-frontmatter-value:focus': {
      borderBottomColor: 'var(--color-accent)',
    },
    '.cm-frontmatter-add-btn': {
      display: 'block',
      marginTop: '6px',
      padding: '2px 8px',
      background: 'transparent',
      border: '1px dashed var(--color-border)',
      borderRadius: '4px',
      color: 'var(--color-text-muted)',
      fontSize: '11px',
      cursor: 'pointer',
      width: '100%',
      textAlign: 'left',
    },
    '.cm-frontmatter-add-btn:hover': {
      borderColor: 'var(--color-accent)',
      color: 'var(--color-accent)',
    },
    '.cm-add-frontmatter-btn': {
      marginBottom: '8px',
    },
    // `, .cm-hashtag *` + !important：列表内容被 lezer 整体打上 tags.list
    // 高亮（color: var(--color-text)），其 span 会嵌套在标签 mark 内，需覆盖之。
    // 与 .cm-wikilink 同一处理。
    '.cm-hashtag, .cm-hashtag *': {
      color: 'var(--color-accent) !important',
    },
    '.cm-hashtag': {
      cursor: 'pointer',
    },
    '.cm-hashtag-part:hover': {
      textDecoration: 'underline',
      textUnderlineOffset: '3px',
    },
    '.cm-list-bullet': {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: '1ch',
      height: '1em',
      verticalAlign: 'middle',
      flexShrink: '0',
    },
    '.cm-list-bullet::before': {
      content: '""',
      display: 'block',
      width: '4px',
      height: '4px',
      borderRadius: '50%',
      flexShrink: '0',
      backgroundColor: 'var(--color-text)',
    },
    '.cm-bujo-event': {
      backgroundColor: 'color-mix(in srgb, #4aa3ff 12%, transparent)',
    },
    '.cm-bujo-mood': {
      backgroundColor: 'color-mix(in srgb, #56c596 12%, transparent)',
    },
    '.cm-bujo-idea': {
      backgroundColor: 'color-mix(in srgb, #9d8dff 14%, transparent)',
    },
    '.cm-bujo-important': {
      backgroundColor: 'color-mix(in srgb, #ff5a5a 14%, transparent)',
    },
    '.cm-bujo-attention': {
      backgroundColor: 'color-mix(in srgb, #ffcc44 16%, transparent)',
    },
  },
  { dark: true },
)

export const darkHighlightStyle = HighlightStyle.define([
  {
    tag: tags.heading1,
    color: 'var(--color-text)',
    fontWeight: 'bold',
    fontSize: '1.35em',
  },
  {
    tag: tags.heading2,
    color: 'var(--color-text)',
    fontWeight: 'bold',
    fontSize: '1.15em',
  },
  { tag: tags.heading3, color: 'var(--color-text)', fontWeight: '600' },
  { tag: tags.heading4, color: 'var(--color-text-muted)' },
  { tag: tags.heading5, color: 'var(--color-text-muted)' },
  { tag: tags.heading6, color: 'var(--color-text-muted)' },
  { tag: tags.strong, color: 'var(--color-text)', fontWeight: 'bold' },
  { tag: tags.emphasis, color: 'var(--color-accent)', fontStyle: 'italic' },
  {
    tag: tags.strikethrough,
    color: 'var(--color-text-muted)',
    textDecoration: 'line-through',
  },
  { tag: tags.link, color: 'var(--color-accent)' },
  { tag: tags.url, color: 'var(--color-accent)' },
  { tag: tags.monospace, color: 'var(--color-danger)', fontFamily: 'monospace' },
  { tag: tags.quote, color: 'var(--color-text-muted)', fontStyle: 'italic' },
  { tag: tags.list, color: 'var(--color-text)' },
  { tag: tags.meta, color: 'var(--color-text-muted)' },
])
