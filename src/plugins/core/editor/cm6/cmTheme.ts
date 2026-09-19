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
    '&.cm-focused': { outline: 'none' },
    '.cm-content:focus': { outline: 'none' },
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
      display: 'block',
      boxSizing: 'border-box',
      width: '100%', height: '100%', margin: '0', padding: '0',
      accentColor: 'var(--color-accent)',
    },
    '.cm-task-control': {
      position: 'relative', display: 'inline-block',
      width: '1em', height: '1em', marginRight: '4px',
      verticalAlign: '-0.125em', lineHeight: '1',
    },
    '.cm-task-control--special .cm-task-checkbox': {
      appearance: 'none',
      border: '1px solid currentColor', borderRadius: '3px',
      color: 'var(--color-accent)', background: 'transparent',
    },
    '.cm-task-status-symbol': {
      position: 'absolute', inset: '0', display: 'flex',
      alignItems: 'center', justifyContent: 'center', pointerEvents: 'none',
      fontSize: '0.85em', lineHeight: '1', fontWeight: '700', color: 'var(--color-accent)',
    },
    '.cm-task-control[data-status="-"]': { opacity: '0.55' },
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
    '.cm-table-editor': {
      position: 'relative',
      width: '100%',
      boxSizing: 'border-box',
    },
    '.cm-table-editor__scroller': {
      width: '100%',
      overflowX: 'auto',
      padding: '2px 0',
      boxSizing: 'border-box',
    },
    '.cm-table-widget': {
      borderCollapse: 'collapse',
      width: '100%',
      fontSize: '14px',
    },
    '.cm-table-widget th, .cm-table-widget td': {
      position: 'relative',
      minWidth: '148px',
      border: '1px solid var(--color-border)',
      padding: '0',
      textAlign: 'left',
      color: 'var(--color-text)',
    },
    '.cm-table-editor--preview th, .cm-table-editor--preview td': {
      minWidth: '112px',
      padding: '5px 12px',
    },
    '.cm-table-widget thead': {
      background: 'var(--color-surface)',
    },
    '.cm-table-widget thead th': {
      color: 'var(--color-accent)',
      fontWeight: 'bold',
    },
    '.cm-table-widget [data-alignment="center"]': {
      textAlign: 'center',
    },
    '.cm-table-widget [data-alignment="right"]': {
      textAlign: 'right',
    },
    '.cm-table-editor__input': {
      display: 'block',
      width: '100%',
      minWidth: '132px',
      boxSizing: 'border-box',
      padding: '6px 11px',
      border: '0',
      outline: 'none',
      color: 'inherit',
      background: 'transparent',
      font: 'inherit',
      textAlign: 'inherit',
    },
    '.cm-table-editor__input:focus': {
      boxShadow: 'inset 0 0 0 2px var(--color-accent)',
      background: 'var(--color-surface-raised)',
    },
    '.cm-table-widget thead .cm-table-editor__input': {
      paddingRight: '78px',
    },
    '.cm-table-widget .cm-table-editor__action-cell': {
      minWidth: '32px',
      width: '32px',
      padding: '0',
      border: '0',
      background: 'transparent',
      whiteSpace: 'nowrap',
    },
    '.cm-table-editor__action-cell--leading': {
      paddingRight: '4px !important',
      textAlign: 'right !important',
    },
    '.cm-table-editor__action-cell--trailing': {
      paddingLeft: '4px !important',
      textAlign: 'left !important',
    },
    '.cm-table-editor__action, .cm-table-editor__tool, .cm-table-editor__add-row': {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: '26px',
      height: '26px',
      padding: '5px',
      border: '0',
      borderRadius: 'var(--workspace-control-radius)',
      color: 'var(--color-text-muted)',
      background: 'transparent',
      cursor: 'pointer',
    },
    '.cm-table-editor__action:hover, .cm-table-editor__tool:hover, .cm-table-editor__add-row:hover': {
      color: 'var(--color-text)',
      background: 'var(--color-surface-hover)',
    },
    '.cm-table-editor__action svg, .cm-table-editor__tool svg, .cm-table-editor__add-row svg': {
      width: '14px',
      height: '14px',
    },
    '.cm-table-editor__column-tools': {
      position: 'absolute',
      top: '2px',
      right: '2px',
      zIndex: '2',
      display: 'flex',
      alignItems: 'center',
      padding: '1px',
      borderRadius: 'var(--workspace-control-radius)',
      opacity: '0',
      background: 'var(--color-surface-raised)',
      boxShadow: '0 1px 4px rgba(0, 0, 0, 0.18)',
      transition: 'opacity 120ms ease',
    },
    '.cm-table-widget th:hover .cm-table-editor__column-tools, .cm-table-widget th:focus-within .cm-table-editor__column-tools': {
      opacity: '1',
    },
    '.cm-table-editor__tool:disabled': {
      opacity: '0.35',
      cursor: 'default',
    },
    '.cm-table-editor__drag-handle': {
      cursor: 'grab',
      touchAction: 'none',
    },
    '.cm-table-editor__drag-handle:active': {
      cursor: 'grabbing',
    },
    '.cm-table-widget tbody .cm-table-editor__action-cell > button': {
      opacity: '0.42',
    },
    '.cm-table-widget tbody tr:hover .cm-table-editor__action-cell > button, .cm-table-widget tbody .cm-table-editor__action-cell > button:focus': {
      opacity: '1',
    },
    '.cm-table-widget tr[data-drop-position] td:not(.cm-table-editor__action-cell)': {
      background: 'var(--color-surface-hover)',
    },
    '.cm-table-widget tr[data-drop-position="before"] td': {
      boxShadow: 'inset 0 3px 0 var(--color-accent)',
    },
    '.cm-table-widget tr[data-drop-position="after"] td': {
      boxShadow: 'inset 0 -3px 0 var(--color-accent)',
    },
    '.cm-table-widget th[data-drop-position="before"]': {
      boxShadow: 'inset 3px 0 0 var(--color-accent)',
      background: 'var(--color-surface-hover)',
    },
    '.cm-table-widget th[data-drop-position="after"]': {
      boxShadow: 'inset -3px 0 0 var(--color-accent)',
      background: 'var(--color-surface-hover)',
    },
    '.cm-table-widget tr.cm-table-editor__drag-source > td, .cm-table-widget .cm-table-editor__drag-source': {
      opacity: '0.3',
      transition: 'opacity 100ms ease',
    },
    '.cm-table-editor--dragging .cm-table-editor__input': {
      pointerEvents: 'none',
    },
    '.cm-table-editor--dragging .cm-table-editor__column-tools': {
      opacity: '0',
    },
    '.cm-table-editor__add-row': {
      width: '100%',
      height: '24px',
      marginTop: '2px',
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
    '.cm-frontmatter-block, .cm-add-frontmatter-block': {
      display: 'block',
      paddingBottom: '16px',
    },
    '.cm-frontmatter-widget': {
      background: 'var(--color-surface-raised)',
      border: '1px solid var(--color-border)',
      borderRadius: '6px',
      padding: '10px 16px',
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
      marginBottom: '0',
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
