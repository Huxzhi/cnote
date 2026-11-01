/**
 * cnote-image: an image view registered through cnoteWorkspace.
 */
// @ts-nocheck
import * as React from 'react'

const h = React.createElement

const IMAGE_RE = /\.(?:png|jpe?g|gif|webp|bmp|ico|avif|svg)$/i

function assetUrl(path) {
  return `/api/vault-index/asset?path=${encodeURIComponent(path)}`
}

function ImageView({ file }) {
  if (!file) return h('div', { style: { padding: 24, opacity: 0.6 } }, 'No image')
  const src = assetUrl(file.path)
  const attachment = file.metadata?.attachment
  const width = attachment?.width
  const height = attachment?.height
  return h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        overflow: 'auto',
        background: 'var(--dsw-alias-bg-base, transparent)',
      },
    },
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
      width && height ? h('span', null, `${width} × ${height}`) : null,
      h(
        'a',
        {
          href: src,
          target: '_blank',
          rel: 'noopener noreferrer',
          style: { marginLeft: 'auto', color: 'var(--dsw-alias-brand-primary, #4ea1ff)' },
        },
        'Open',
      ),
    ),
    h(
      'div',
      { style: { flex: '1 1 auto', minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 } },
      h('img', {
        src,
        alt: file.path,
        style: {
          maxWidth: '100%',
          maxHeight: '100%',
          objectFit: 'contain',
          imageRendering: 'auto',
          boxShadow: '0 4px 24px rgba(0,0,0,.18)',
        },
      }),
    ),
  )
}

export default {
  apply(ctx) {
    const register = (workspace) => {
      if (!workspace || typeof workspace.registerView !== 'function') return
      const dispose = workspace.registerView({
        id: 'cnote.image',
        title: 'Image',
        match: (file) => (file && IMAGE_RE.test(file.path) ? 200 : 0),
        component: ImageView,
      })
      ctx.effect(() => dispose, 'cnote-image: view')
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
