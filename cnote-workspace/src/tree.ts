/**
 * File tree rendered by cnote-workspace. The data comes from the `cnote`
 * source service; the tree owns expansion, filtering and file activation, not
 * the shell.
 */
// @ts-nocheck
import * as React from 'react'

const h = React.createElement

const styles = {
  empty: {
    padding: '28px 12px',
    textAlign: 'center',
    color: 'var(--dsw-alias-label-secondary, inherit)',
    fontSize: 12,
  },
  folder: {
    display: 'flex',
    width: '100%',
    alignItems: 'center',
    gap: 4,
    padding: '4px 6px',
    border: 'none',
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
    borderRadius: 6,
  },
  file: {
    display: 'block',
    width: '100%',
    padding: '4px 8px',
    border: 'none',
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
    borderRadius: 6,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  activeFile: {
    background: 'var(--dsw-alias-interactive-bg-active, rgba(127,127,127,.16))',
  },
  muted: { color: 'var(--dsw-alias-label-secondary, inherit)' },
  chip: {
    padding: '2px 8px',
    border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.3))',
    borderRadius: 999,
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    fontSize: 11,
    cursor: 'pointer',
  },
}

function buildTree(files) {
  const root = { dirs: new Map(), files: [] }
  for (const file of files) {
    const parts = file.path.split('/')
    let node = root
    for (const part of parts.slice(0, -1)) {
      let child = node.dirs.get(part)
      if (!child) {
        child = { dirs: new Map(), files: [] }
        node.dirs.set(part, child)
      }
      node = child
    }
    node.files.push(file)
  }
  return root
}

function TreeNode({ node, prefix, depth, selected, collapsed, onToggle, onOpen }) {
  const dirs = [...node.dirs.entries()].sort(([a], [b]) => a.localeCompare(b))
  const files = [...node.files].sort((a, b) => a.path.localeCompare(b.path))
  return h(
    'div',
    null,
    dirs.map(([name, child]) => {
      const path = prefix ? `${prefix}/${name}` : name
      const isCollapsed = collapsed.has(path)
      return h(
        'div',
        { key: `d:${path}` },
        h(
          'button',
          {
            type: 'button',
            style: { ...styles.folder, paddingLeft: `${6 + depth * 12}px` },
            onClick: () => onToggle(path),
          },
          h('span', { style: styles.muted }, isCollapsed ? '▸' : '▾'),
          h('span', null, name),
        ),
        isCollapsed
          ? null
          : h(TreeNode, {
              node: child,
              prefix: path,
              depth: depth + 1,
              selected,
              collapsed,
              onToggle,
              onOpen,
            }),
      )
    }),
    files.map((file) =>
      h(
        'button',
        {
          key: `f:${file.path}`,
          type: 'button',
          title: file.path,
          style: {
            ...styles.file,
            paddingLeft: `${8 + depth * 12}px`,
            ...(selected === file.path ? styles.activeFile : {}),
          },
          onClick: () => onOpen(file.path),
        },
        file.name,
      ),
    ),
  )
}

export function WorkspaceTreeHost({ store, t, query, sourceHolder }) {
  const source = React.useSyncExternalStore(
    sourceHolder.subscribe,
    sourceHolder.getSnapshot,
    sourceHolder.getSnapshot,
  )
  if (!source) return h('div', { style: styles.empty }, t('loading'))
  return h(WorkspaceTree, { source, store, t, query })
}

export function WorkspaceTree({ source, store, t, query }) {
  const sourceState = React.useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot)
  const workspaceState = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [collapsed, setCollapsed] = React.useState(() => new Set())

  React.useEffect(() => {
    void source.ensureLoaded()
  }, [source])

  const files = sourceState.files
  const filtered = React.useMemo(() => {
    const text = String(query || '').trim().toLowerCase()
    if (text === '') return null
    const tag = text.startsWith('tag:') ? text.slice(4) : null
    return files
      .filter((item) => {
        if (tag !== null) return item.tags.some((value) => value.toLowerCase() === tag)
        return [item.path, item.title, ...item.tags].join(' ').toLowerCase().includes(text)
      })
      .slice(0, 300)
  }, [files, query])
  const tree = React.useMemo(() => buildTree(files), [files])
  const activeTab = store.activeTab()
  const selected = activeTab ? activeTab.path : null
  const status = sourceState.status

  if (!sourceState.loaded && sourceState.loading) {
    return h('div', { style: styles.empty }, t('loading'))
  }
  if (sourceState.error && !sourceState.loaded) {
    return h(
      'div',
      { style: styles.empty },
      h('p', null, sourceState.error),
      h(
        'button',
        {
          type: 'button',
          style: styles.chip,
          onClick: () => void source.refresh(),
        },
        t('retry'),
      ),
    )
  }
  if (!status || status.ready !== true) {
    return h(
      'div',
      { style: styles.empty },
      h(
        'p',
        null,
        status && status.configError
          ? status.configError.message
          : status && status.lastError
            ? status.lastError.message
            : t('unconfigured'),
      ),
      source.openConfig
        ? h(
            'button',
            {
              type: 'button',
              style: styles.chip,
              onClick: () => source.openConfig(),
            },
            t('configure'),
          )
        : null,
      h(
        'button',
        {
          type: 'button',
          style: { ...styles.chip, marginLeft: 6 },
          onClick: () => void source.refresh(),
        },
        t('retry'),
      ),
    )
  }
  if (filtered !== null) {
    if (filtered.length === 0) return h('div', { style: styles.empty }, t('noMatch'))
    return h(
      'div',
      null,
      filtered.map((item) =>
        h(
          'button',
          {
            key: item.path,
            type: 'button',
            title: item.path,
            style: { ...styles.file, ...(selected === item.path ? styles.activeFile : {}) },
            onClick: () => void store.openFile(item.path),
          },
          item.path,
        ),
      ),
    )
  }
  if (files.length === 0) return h('div', { style: styles.empty }, t('emptyTree'))
  return h(TreeNode, {
    node: tree,
    prefix: '',
    depth: 0,
    selected,
    collapsed,
    onToggle: (path) => {
      setCollapsed((current) => {
        const next = new Set(current)
        if (next.has(path)) next.delete(path)
        else next.add(path)
        return next
      })
    },
    onOpen: (path) => void store.openFile(path),
  })
}
