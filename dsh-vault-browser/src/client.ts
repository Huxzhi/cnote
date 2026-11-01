/**
 * Source for the bundled dsh-vault-browser client. Build with scripts/build-client.mjs.
 */
// @ts-nocheck
import * as React from 'react'
import { api } from './api.ts'
import { createWorkspaceStore } from './workspace.ts'
import { registerBuiltinViews, WorkspacePanes } from './workspace-ui.ts'

    const h = React.createElement

    const NS = 'vaultBrowser'
    const PANEL = 'cnote'

    const zh = {
      panel: 'cnote',
      title: 'cnote',
      search: '搜索文件、标题或标签',
      refresh: '刷新',
      newNote: '新建笔记',
      tree: '文件',
      emptyTree: '没有可显示的文件',
      emptyFile: '选择左侧文件以查看正文、元信息与反链。',
      loading: '正在读取 cnote…',
      unconfigured: 'cnote 尚未配置。请先在 Plugins 页配置索引路径。',
      configure: '配置 cnote 索引',
      retry: '重试',
      metadata: '元信息',
      backlinks: '反链',
      outgoing: '出链',
      tags: '标签',
      aliases: '别名',
      headings: '标题',
      frontmatter: 'Frontmatter',
      noBacklinks: '暂无反链',
      noOutgoing: '暂无出链',
      noTags: '无标签',
      edit: '编辑',
      save: '保存',
      saving: '保存中…',
      cancel: '取消',
      saved: '已保存',
      saveFailed: '保存失败',
      newPrompt: '输入新笔记的相对路径',
      newDefault: '新笔记.md',
      createFailed: '创建失败',
      ambiguous: '链接目标有歧义',
      missing: '链接目标不存在',
      resolved: '已解析',
      files: '文件',
      links: '链接',
      unresolved: '未解析',
      size: '大小',
      hash: '内容哈希',
      version: '版本',
      previewLimit: '正文过大，仅显示前 200 KB。',
      filters: '筛选',
      clearFilter: '清除筛选',
      hideLeft: '隐藏文件栏',
      showLeft: '显示文件栏',
      hideRight: '隐藏信息栏',
      showRight: '显示信息栏',
      kindNote: '笔记',
      kindAttachment: '附件',
      kindOther: '其他',
      noMatch: '没有匹配的文件',
      allTags: '全部标签',
    }

    const en = {
      panel: 'cnote',
      title: 'cnote',
      search: 'Search files, titles or tags',
      refresh: 'Refresh',
      newNote: 'New note',
      tree: 'Files',
      emptyTree: 'No files to show',
      emptyFile: 'Pick a file to read its content, metadata and backlinks.',
      loading: 'Reading cnote…',
      unconfigured: 'cnote is not configured. Set the index path on the Plugins page first.',
      configure: 'Configure cnote index',
      retry: 'Retry',
      metadata: 'Metadata',
      backlinks: 'Backlinks',
      outgoing: 'Outgoing',
      tags: 'Tags',
      aliases: 'Aliases',
      headings: 'Headings',
      frontmatter: 'Frontmatter',
      noBacklinks: 'No backlinks',
      noOutgoing: 'No outgoing links',
      noTags: 'No tags',
      edit: 'Edit',
      save: 'Save',
      saving: 'Saving…',
      cancel: 'Cancel',
      saved: 'Saved',
      saveFailed: 'Save failed',
      newPrompt: 'Enter the new note path relative to the library root',
      newDefault: 'New note.md',
      createFailed: 'Create failed',
      ambiguous: 'The link target is ambiguous',
      missing: 'The link target does not exist',
      resolved: 'Resolved',
      files: 'files',
      links: 'links',
      unresolved: 'unresolved',
      size: 'Size',
      hash: 'Content hash',
      version: 'Version',
      previewLimit: 'The file is large; only the first 200 KB is rendered.',
      filters: 'Filter',
      clearFilter: 'Clear filter',
      hideLeft: 'Hide files panel',
      showLeft: 'Show files panel',
      hideRight: 'Hide info panel',
      showRight: 'Show info panel',
      kindNote: 'Note',
      kindAttachment: 'Attachment',
      kindOther: 'Other',
      noMatch: 'No matching files',
      allTags: 'All tags',
    }

    const styles = {
      root: {
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        background: 'var(--dsw-alias-bg-base, transparent)',
        color: 'var(--dsw-alias-label-primary, inherit)',
        fontSize: '13px',
      },
      header: {
        display: 'flex',
        gap: '12px',
        alignItems: 'center',
        padding: '10px 16px',
        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.25))',
        flex: '0 0 auto',
      },
      heading: {
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        minWidth: '120px',
      },
      title: { fontWeight: 650, fontSize: '15px' },
      status: {
        color: 'var(--dsw-alias-label-secondary, inherit)',
        fontSize: '11px',
        whiteSpace: 'nowrap',
      },
      search: {
        flex: '1 1 auto',
        minWidth: '120px',
        padding: '6px 10px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.35))',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-1, transparent)',
        color: 'inherit',
        font: 'inherit',
        outline: 'none',
      },
      button: {
        padding: '6px 12px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.35))',
        borderRadius: '8px',
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      primary: {
        padding: '6px 14px',
        border: '1px solid transparent',
        borderRadius: '8px',
        background: 'var(--dsw-alias-brand-primary, #0f766e)',
        color: '#fff',
        font: 'inherit',
        fontWeight: 600,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      body: { display: 'flex', flex: '1 1 auto', minHeight: 0 },
      tree: {
        width: '270px',
        minWidth: '190px',
        overflow: 'auto',
        borderRight: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.25))',
        padding: '8px',
        flex: '0 0 auto',
      },
      content: { flex: '1 1 auto', minWidth: 0, overflow: 'auto', padding: '22px 26px' },
      meta: {
        width: '300px',
        minWidth: '220px',
        overflow: 'auto',
        borderLeft: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.25))',
        padding: '14px',
        flex: '0 0 auto',
      },
      folder: {
        display: 'flex',
        width: '100%',
        alignItems: 'center',
        gap: '4px',
        padding: '4px 6px',
        border: 'none',
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
        borderRadius: '6px',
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
        borderRadius: '6px',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      activeFile: { background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,.14))' },
      chip: {
        display: 'inline-flex',
        maxWidth: '100%',
        padding: '2px 7px',
        borderRadius: '999px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.3))',
        color: 'var(--dsw-alias-label-secondary, inherit)',
        fontSize: '11px',
        cursor: 'pointer',
        background: 'transparent',
      },
      section: { marginBottom: '18px' },
      sectionTitle: {
        margin: '0 0 8px',
        fontSize: '11px',
        letterSpacing: '.04em',
        textTransform: 'uppercase',
        color: 'var(--dsw-alias-label-secondary, inherit)',
      },
      link: { color: 'var(--dsw-alias-brand-primary, #0f766e)', cursor: 'pointer' },
      code: {
        margin: 0,
        padding: '8px',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,.1))',
        overflow: 'auto',
        fontSize: '12px',
        lineHeight: 1.5,
      },
      notice: {
        margin: '0 0 12px',
        padding: '7px 10px',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,.12))',
        color: 'var(--dsw-alias-label-secondary, inherit)',
      },
      error: { color: 'var(--dsw-alias-state-error-primary, #d33)' },
      muted: { color: 'var(--dsw-alias-label-secondary, inherit)' },
      textarea: {
        width: '100%',
        minHeight: '55vh',
        boxSizing: 'border-box',
        padding: '12px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.35))',
        borderRadius: '10px',
        background: 'var(--dsw-alias-bg-layer-1, transparent)',
        color: 'inherit',
        font: '13px/1.6 ui-monospace, SFMono-Regular, Consolas, monospace',
        resize: 'vertical',
        outline: 'none',
      },
      empty: { padding: '40px 20px', textAlign: 'center', color: 'var(--dsw-alias-label-secondary, inherit)' },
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

    function VaultIcon({ size = 20, active }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: active ? 2 : 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        h('path', { d: 'M3 6.5h6l2 2.2h10v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z' }),
        h('path', { d: 'M3 9h18' }),
        h('path', { d: 'M8 14h5M8 17h3' }),
      )
    }

    function tagButton(tag, onClick) {
      return h('button', { key: tag, type: 'button', style: styles.chip, onClick }, `#${tag}`)
    }

    function StatusLine({ t, status }) {
      if (!status) return null
      const parts = [
        status.phase,
        `${status.fileCount} ${t('files')}`,
        `${status.linkCount} ${t('links')}`,
        status.unresolvedLinkCount > 0 ? `${status.unresolvedLinkCount} ${t('unresolved')}` : null,
      ].filter(Boolean)
      return h('span', { style: styles.status }, parts.join(' · '))
    }

    function ResizeHandle({ side, width, workspace }) {
      const start = (event) => {
        event.preventDefault()
        event.stopPropagation()
        const origin = event.clientX
        const initial = width
        const previous = document.body.style.userSelect
        document.body.style.userSelect = 'none'
        const move = (moveEvent) => {
          const delta = side === 'left' ? moveEvent.clientX - origin : origin - moveEvent.clientX
          workspace.setRegionWidth(side, initial + delta)
        }
        const stop = () => {
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', stop)
          document.body.style.userSelect = previous
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', stop)
      }
      return h('div', {
        role: 'separator',
        title: 'Drag to resize',
        style: {
          flex: '0 0 6px',
          cursor: 'col-resize',
          background: 'transparent',
          position: 'relative',
          zIndex: 2,
        },
        onPointerDown: start,
      })
    }

    function VaultPage({ t, openConfig, workspace }) {
      const [snapshot, setSnapshot] = React.useState(null)
      const [loadState, setLoadState] = React.useState('loading')
      const [error, setError] = React.useState(null)
      const [query, setQuery] = React.useState('')
      const [collapsed, setCollapsed] = React.useState(() => new Set())
      const [notice, setNotice] = React.useState(null)
      const restored = React.useRef(false)
      const workspaceState = React.useSyncExternalStore(
        workspace.subscribe,
        workspace.getSnapshot,
        workspace.getSnapshot,
      )
      const activeTab = workspace.activeTab()
      const file = activeTab ? activeTab.file : null
      const selected = activeTab ? activeTab.path : null

      async function loadTree({ initial = false } = {}) {
        if (initial) setLoadState('loading')
        setError(null)
        try {
          const value = await api('tree')
          setSnapshot(value)
          setLoadState('ready')
          workspace.setAfterSave(() => {
            void loadTree()
          })
          if (!restored.current) {
            restored.current = true
            workspace.setVaultKey(value.status && value.status.activePath ? value.status.activePath : 'default')
            const restoredTabs = await workspace.restore()
            if (!restoredTabs && value.files.length > 0) {
              const first = value.files.find((item) => item.kind === 'note') ?? value.files[0]
              void workspace.openFile(first.path)
            }
          }
        } catch (cause) {
          setLoadState('error')
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      }

      React.useEffect(() => {
        void loadTree({ initial: true })
        // A single mount read; refresh is explicit.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [])

      React.useEffect(
        () => () => {
          workspace.setAfterSave(null)
        },
        [workspace],
      )

      const tree = React.useMemo(() => buildTree(snapshot ? snapshot.files : []), [snapshot])
      const filtered = React.useMemo(() => {
        const text = query.trim().toLowerCase()
        if (text === '') return null
        const tag = text.startsWith('tag:') ? text.slice(4) : null
        return (snapshot ? snapshot.files : [])
          .filter((item) => {
            if (tag !== null) return item.tags.some((value) => value.toLowerCase() === tag)
            return [item.path, item.title, ...item.tags].join(' ').toLowerCase().includes(text)
          })
          .slice(0, 300)
      }, [snapshot, query])

      const follow = async (target, kind) => {
        if (/^(?:https?|mailto):/i.test(target)) {
          window.open(target, '_blank', 'noopener,noreferrer')
          return
        }
        try {
          const resolution = await api('resolve', {
            target,
            from: selected || undefined,
            kind,
          })
          if (resolution.kind === 'resolved') {
            await workspace.openFile(resolution.path)
          } else if (resolution.kind === 'ambiguous') {
            setNotice({
              kind: 'error',
              text: `${t('ambiguous')}: ${resolution.candidates.map((item) => item.path).join(', ')}`,
            })
          } else {
            setNotice({ kind: 'error', text: t('missing') })
          }
        } catch (cause) {
          setNotice({ kind: 'error', text: cause instanceof Error ? cause.message : String(cause) })
        }
      }

      const createNote = async () => {
        const path = window.prompt(t('newPrompt'), t('newDefault'))
        if (path === null) return
        const normalized = path.trim().replaceAll('\\', '/').replace(/^\/+/, '')
        if (normalized === '') return
        const name = normalized.slice(normalized.lastIndexOf('/') + 1).replace(/\.md$/i, '')
        try {
          await api('write', {
            path: normalized,
            content: `# ${name}\n`,
            create: true,
          })
          await loadTree()
          await workspace.openFile(normalized)
        } catch (cause) {
          setNotice({
            kind: 'error',
            text: `${t('createFailed')}: ${cause instanceof Error ? cause.message : String(cause)}`,
          })
        }
      }

      const refresh = async () => {
        await loadTree()
        await workspace.reloadActive()
      }

      if (loadState === 'loading' && snapshot === null) {
        return h('div', { style: styles.empty }, t('loading'))
      }
      if (loadState === 'error' && snapshot === null) {
        return h(
          'div',
          { style: styles.empty },
          h('p', { style: styles.error }, error || t('unconfigured')),
          h(
            'div',
            { style: { display: 'flex', gap: '8px', justifyContent: 'center' } },
            openConfig
              ? h('button', { type: 'button', style: styles.primary, onClick: openConfig }, t('configure'))
              : null,
            h('button', { type: 'button', style: styles.button, onClick: () => void loadTree() }, t('retry')),
          ),
        )
      }

      const status = snapshot ? snapshot.status : null
      const ready = status && status.ready === true
      const visibleError = notice ? notice.text : workspaceState.error
      const left = workspaceState.regions.left
      const right = workspaceState.regions.right

      return h(
        'div',
        { style: styles.root },
        h(
          'header',
          { style: styles.header },
          h(
            'div',
            { style: styles.heading },
            h('span', { style: styles.title }, t('title')),
            ready
              ? h(StatusLine, { t, status })
              : h('span', { style: styles.status }, status ? status.phase : ''),
          ),
          h('input', {
            style: styles.search,
            type: 'search',
            value: query,
            placeholder: t('search'),
            disabled: !ready,
            onChange: (event) => setQuery(event.target.value),
          }),
          h(
            'button',
            {
              type: 'button',
              style: { ...styles.button, padding: '5px 9px' },
              title: left.visible ? t('hideLeft') : t('showLeft'),
              onClick: () => workspace.toggleRegion('left'),
            },
            left.visible ? '◧' : '▢',
          ),
          h(
            'button',
            {
              type: 'button',
              style: { ...styles.button, padding: '5px 9px' },
              title: right.visible ? t('hideRight') : t('showRight'),
              onClick: () => workspace.toggleRegion('right'),
            },
            right.visible ? '◨' : '▢',
          ),
          h('button', { type: 'button', style: styles.button, onClick: () => void refresh(), disabled: !ready }, t('refresh')),
          h('button', { type: 'button', style: styles.button, onClick: () => void createNote(), disabled: !ready }, t('newNote')),
        ),
        h(
          'div',
          { style: styles.body },
          left.visible
            ? h(
                'aside',
                { className: 'cnote-sidebar-left', style: { ...styles.tree, minWidth: 0, width: `${left.width}px`, flex: `0 0 ${left.width}px` } },
                !ready
                  ? h(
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
                      openConfig
                        ? h('button', { type: 'button', style: styles.primary, onClick: openConfig }, t('configure'))
                        : null,
                      h('button', { type: 'button', style: styles.button, onClick: () => void loadTree() }, t('retry')),
                    )
                  : filtered !== null
                    ? filtered.length === 0
                      ? h('div', { style: styles.empty }, t('noMatch'))
                      : filtered.map((item) =>
                          h(
                            'button',
                            {
                              key: item.path,
                              type: 'button',
                              title: item.path,
                              style: { ...styles.file, ...(selected === item.path ? styles.activeFile : {}) },
                              onClick: () => void workspace.openFile(item.path),
                            },
                            item.path,
                          ),
                        )
                    : snapshot.files.length === 0
                      ? h('div', { style: styles.empty }, t('emptyTree'))
                      : h(TreeNode, {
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
                          onOpen: (path) => void workspace.openFile(path),
                        }),
              )
            : null,
          left.visible ? h(ResizeHandle, { side: 'left', width: left.width, workspace }) : null,
          h(
            'main',
            {
              style: {
                ...styles.content,
                display: 'flex',
                flexDirection: 'column',
                padding: 0,
                overflow: 'hidden',
              },
            },
            visibleError
              ? h(
                  'p',
                  {
                    style: {
                      ...styles.notice,
                      margin: '8px 12px',
                      ...(notice && notice.kind === 'error' ? styles.error : {}),
                      flex: '0 0 auto',
                    },
                  },
                  visibleError,
                )
              : null,
            h(
              'div',
              { style: { flex: '1 1 auto', minWidth: 0, minHeight: 0, display: 'flex' } },
              h(WorkspacePanes, { store: workspace, t }),
            ),
          ),
          right.visible ? h(ResizeHandle, { side: 'right', width: right.width, workspace }) : null,
          right.visible
            ? h(
                'aside',
                { className: 'cnote-sidebar-right', style: { ...styles.meta, minWidth: 0, width: `${right.width}px`, flex: `0 0 ${right.width}px` } },
                file
                  ? h(
                      'div',
                      null,
                      h(
                        'section',
                        { style: styles.section },
                        h('h2', { style: styles.sectionTitle }, t('metadata')),
                        h(
                          'div',
                          { style: { display: 'grid', gap: '6px', fontSize: '12px' } },
                          h('div', null, `${t('size')}: ${file.size}`),
                          h('div', null, `${t('version')}: ${file.version}`),
                          h('div', { style: { wordBreak: 'break-all' } }, `${t('hash')}: ${file.contentHash}`),
                        ),
                        h(
                          'div',
                          { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' } },
                          file.metadata.tags.length > 0
                            ? file.metadata.tags.map((tag) => tagButton(tag, () => setQuery(`tag:${tag}`)))
                            : h('span', { style: styles.muted }, t('noTags')),
                        ),
                        file.metadata.aliases.length > 0
                          ? h(
                              'div',
                              { style: { marginTop: '10px', fontSize: '12px' } },
                              h('div', { style: styles.sectionTitle }, t('aliases')),
                              file.metadata.aliases.map((alias) => h('div', { key: alias }, alias)),
                            )
                          : null,
                      ),
                      h(
                        'section',
                        { style: styles.section },
                        h('h2', { style: styles.sectionTitle }, t('headings')),
                        file.metadata.headings.length === 0
                          ? h('span', { style: styles.muted }, '—')
                          : file.metadata.headings.map((heading, index) =>
                              h(
                                'div',
                                {
                                  key: index,
                                  style: {
                                    paddingLeft: `${(heading.level - 1) * 12}px`,
                                    fontSize: '12px',
                                    marginBottom: '3px',
                                  },
                                },
                                `${heading.text} `,
                                h('span', { style: styles.muted }, `L${heading.line}`),
                              ),
                            ),
                      ),
                      h(
                        'section',
                        { style: styles.section },
                        h('h2', { style: styles.sectionTitle }, t('frontmatter')),
                        h('pre', { style: styles.code }, JSON.stringify(file.metadata.frontmatter, null, 2)),
                      ),
                      h(
                        'section',
                        { style: styles.section },
                        h('h2', { style: styles.sectionTitle }, t('backlinks')),
                        file.backlinks.length === 0
                          ? h('span', { style: styles.muted }, t('noBacklinks'))
                          : file.backlinks.map((backlink) =>
                              h(
                                'button',
                                {
                                  key: backlink.source,
                                  type: 'button',
                                  style: {
                                    ...styles.file,
                                    padding: 0,
                                    marginBottom: '4px',
                                    color: 'var(--dsw-alias-brand-primary, #0f766e)',
                                  },
                                  onClick: () => void workspace.openFile(backlink.source),
                                },
                                `${backlink.source} (${backlink.links.length})`,
                              ),
                            ),
                      ),
                      h(
                        'section',
                        { style: styles.section },
                        h('h2', { style: styles.sectionTitle }, t('outgoing')),
                        file.outgoing.length === 0
                          ? h('span', { style: styles.muted }, t('noOutgoing'))
                          : file.outgoing.map((link, index) =>
                              h(
                                'button',
                                {
                                  key: `${index}:${link.targetRaw}`,
                                  type: 'button',
                                  style: {
                                    ...styles.file,
                                    padding: 0,
                                    marginBottom: '4px',
                                    color: link.targetPath
                                      ? 'var(--dsw-alias-brand-primary, #0f766e)'
                                      : 'var(--dsw-alias-label-secondary, inherit)',
                                  },
                                  onClick: () => void follow(link.targetRaw, link.kind),
                                },
                                `${link.kind === 'embed' ? '📎 ' : ''}${link.targetPath || link.targetRaw}${link.anchor ? `#${link.anchor}` : ''}`,
                              ),
                            ),
                      ),
                    )
                  : h('div', { style: styles.empty }, t('emptyFile')),
              )
            : null,
        ),
      )
    }

export default {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'vault-browser: locale')
        const workspace = createWorkspaceStore()
        registerBuiltinViews(workspace)
        if (typeof ctx.provide === 'function') ctx.provide('cnoteWorkspace', workspace)
        ctx.effect(() => () => workspace.dispose(), 'cnote: workspace')
        const openConfig = () => {
          const nav = ctx.get ? ctx.get('pluginNavigation') : undefined
          if (nav && typeof nav.openBundle === 'function') {
            nav.openBundle('cnote-index')
          }
        }

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL, order: 30, label: () => 'cnote' },
            VaultIcon,
          ),
        )
        ctx.slots.inject('main', () =>
          ctx.slots.register(
            { name: 'main', key: PANEL, locale: NS },
            (props) => h(VaultPage, { ...props, openConfig, workspace }),
          ),
        )
      },
    }

