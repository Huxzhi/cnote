/**
 * cnote-pdf: a PDF view registered through cnoteWorkspace.
 *
 * Chromium's built-in PDF plugin renders inside the iframe; the link is a
 * fallback for environments that refuse embedding.
 */
// @ts-nocheck
import * as React from 'react'

const h = React.createElement

function assetUrl(path) {
  return `/api/vault-index/asset?path=${encodeURIComponent(path)}`
}

function PdfView({ file }) {
  if (!file) return h('div', { style: { padding: 24, opacity: 0.6 } }, 'No PDF')
  const src = assetUrl(file.path)
  return h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } },
    h(
      'div',
      {
        style: {
          flex: '0 0 auto',
          display: 'flex',
          gap: 8,
          alignItems: 'center',
          padding: '6px 10px',
          borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.2))',
          color: 'var(--dsw-alias-label-secondary, inherit)',
          fontSize: 11,
        },
      },
      h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, file.path),
      h(
        'a',
        {
          href: src,
          target: '_blank',
          rel: 'noopener noreferrer',
          style: { marginLeft: 'auto', color: 'var(--dsw-alias-brand-primary, #4ea1ff)' },
        },
        'Open in tab',
      ),
    ),
    h('iframe', {
      src,
      title: file.path,
      style: {
        flex: '1 1 auto',
        width: '100%',
        minHeight: 0,
        border: 0,
        background: 'var(--dsw-alias-bg-base, transparent)',
      },
    }),
  )
}

export default {
  apply(ctx) {
    const register = (workspace) => {
      if (!workspace || typeof workspace.registerView !== 'function') return
      const dispose = workspace.registerView({
        id: 'cnote.pdf',
        title: 'PDF',
        match: (file) => {
          if (!file) return 0
          if (/\.pdf$/i.test(file.path)) return 200
          return file.metadata?.attachment?.mime === 'application/pdf' ? 200 : 0
        },
        component: PdfView,
      })
      ctx.effect(() => dispose, 'cnote-pdf: view')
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
