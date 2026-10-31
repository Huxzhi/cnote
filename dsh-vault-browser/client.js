/**
 * Client half of dsh-vault-browser.
 *
 * A global sidebar panel that reads Vault data through the same-origin
 * `api/vault-index/*` routes exposed by dsh-vault-index: file tree, metadata,
 * backlinks, wiki-link navigation and a small version-guarded editor.
 */
window.__ModuleLoader__.load({
  id: 'dsh-vault-browser',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'vaultBrowser'
    const PANEL = 'vault-browser'
    const API = '/api/vault-index'

    const zh = {
      panel: 'Vault',
      title: 'Vault 浏览器',
      search: '搜索文件、标题或标签',
      refresh: '刷新',
      newNote: '新建笔记',
      tree: '文件',
      emptyTree: '没有可显示的文件',
      emptyFile: '选择左侧文件以查看正文、元信息与反链。',
      loading: '正在读取 Vault…',
      unconfigured: 'Vault Index 尚未配置。请先在 Plugins 页配置 Vault 路径。',
      configure: '配置 Vault Index',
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
      newPrompt: '输入新笔记的 Vault 相对路径',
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
      kindNote: '笔记',
      kindAttachment: '附件',
      kindOther: '其他',
      noMatch: '没有匹配的文件',
      allTags: '全部标签',
    }

    const en = {
      panel: 'Vault',
      title: 'Vault Browser',
      search: 'Search files, titles or tags',
      refresh: 'Refresh',
      newNote: 'New note',
      tree: 'Files',
      emptyTree: 'No files to show',
      emptyFile: 'Pick a file to read its content, metadata and backlinks.',
      loading: 'Reading the Vault…',
      unconfigured: 'Vault Index is not configured. Set the Vault path on the Plugins page first.',
      configure: 'Configure Vault Index',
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
      newPrompt: 'Enter the new note path relative to the Vault',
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

    async function api(action, body = {}) {
      const response = await fetch(`${API}/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      let payload
      try {
        payload = await response.json()
      } catch {
        throw new Error(`HTTP ${response.status}`)
      }
      if (payload !== null && typeof payload === 'object' && payload.ok === true) {
        return payload.value
      }
      const message =
        payload && typeof payload === 'object' && payload.error && typeof payload.error.message === 'string'
          ? payload.error.message
          : `HTTP ${response.status}`
      throw new Error(message)
    }

    function stripFrontmatter(content) {
      if (!content.startsWith('---')) return content
      const lines = content.split('\n')
      for (let index = 1; index < lines.length; index++) {
        const line = lines[index].replace(/\r$/, '').trim()
        if (line === '---' || line === '...') {
          return lines.slice(index + 1).join('\n')
        }
      }
      return content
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

    function inline(text, onLink, keyPrefix) {
      const token = /(!?\[\[[^\]]+\]\]|\[[^\]]*\]\([^)]*\)|https?:\/\/[^\s<>()]+)/g
      const nodes = []
      let last = 0
      let index = 0
      let match
      while ((match = token.exec(text)) !== null) {
        if (match.index > last) nodes.push(text.slice(last, match.index))
        const value = match[0]
        const key = `${keyPrefix}:${index++}`
        if (value.startsWith('[[') || value.startsWith('![[')) {
          const embed = value.startsWith('!')
          const inner = value.slice(embed ? 3 : 2, -2)
          const pipe = inner.indexOf('|')
          const targetPart = pipe < 0 ? inner : inner.slice(0, pipe)
          const alias = pipe < 0 ? '' : inner.slice(pipe + 1)
          const hash = targetPart.indexOf('#')
          const target = hash < 0 ? targetPart : targetPart.slice(0, hash)
          const anchor = hash < 0 ? '' : targetPart.slice(hash + 1)
          const label = alias || targetPart || `#${anchor}`
          nodes.push(
            h(
              'a',
              {
                key,
                href: '#',
                style: styles.link,
                onClick: (event) => {
                  event.preventDefault()
                  onLink(target, 'wiki')
                },
              },
              embed ? '📎 ' : '',
              label,
            ),
          )
        } else if (value.startsWith('[')) {
          const close = value.indexOf('](')
          const label = value.slice(1, close)
          const url = value.slice(close + 2, -1).split(/\s+/)[0].replace(/^<|>$/g, '')
          if (/^https?:\/\//i.test(url)) {
            nodes.push(h('a', { key, href: url, target: '_blank', rel: 'noreferrer', style: styles.link }, label || url))
          } else {
            nodes.push(
              h(
                'a',
                {
                  key,
                  href: '#',
                  style: styles.link,
                  onClick: (event) => {
                    event.preventDefault()
                    onLink(url, 'markdown')
                  },
                },
                label || url,
              ),
            )
          }
        } else {
          nodes.push(h('a', { key, href: value, target: '_blank', rel: 'noreferrer', style: styles.link }, value))
        }
        last = match.index + value.length
      }
      if (last < text.length) nodes.push(text.slice(last))
      return nodes
    }

    function renderMarkdown(content, onLink) {
      const lines = content.replace(/\r\n/g, '\n').split('\n')
      const blocks = []
      let paragraph = []
      let list = []
      let ordered = false
      let code = null
      let key = 0

      const flushParagraph = () => {
        if (paragraph.length === 0) return
        blocks.push(h('p', { key: `p${key++}`, style: { margin: '0 0 12px', lineHeight: 1.7 } }, inline(paragraph.join(' '), onLink, `p${key}`)))
        paragraph = []
      }
      const flushList = () => {
        if (list.length === 0) return
        blocks.push(
          h(
            ordered ? 'ol' : 'ul',
            { key: `l${key++}`, style: { margin: '0 0 12px', paddingLeft: '22px', lineHeight: 1.7 } },
            list.map((item, index) => h('li', { key: index }, inline(item, onLink, `li${key}:${index}`))),
          ),
        )
        list = []
      }

      for (let index = 0; index < lines.length; index++) {
        const line = lines[index]
        if (code !== null) {
          if (/^```/.test(line)) {
            blocks.push(h('pre', { key: `c${key++}`, style: styles.code }, code.join('\n')))
            code = null
          } else {
            code.push(line)
          }
          continue
        }
        if (/^```/.test(line)) {
          flushParagraph()
          flushList()
          code = []
          continue
        }
        if (line.trim() === '') {
          flushParagraph()
          flushList()
          continue
        }
        const heading = /^(#{1,6})\s+(.*)$/.exec(line)
        if (heading) {
          flushParagraph()
          flushList()
          const level = heading[1].length
          blocks.push(
            h(
              `h${level}`,
              {
                key: `h${key++}`,
                style: {
                  margin: level <= 2 ? '20px 0 10px' : '16px 0 8px',
                  fontSize: level === 1 ? '24px' : level === 2 ? '20px' : '16px',
                  lineHeight: 1.3,
                },
              },
              inline(heading[2], onLink, `h${key}`),
            ),
          )
          continue
        }
        if (/^\s*(?:---+|\*\*\*+)\s*$/.test(line)) {
          flushParagraph()
          flushList()
          blocks.push(
            h('hr', {
              key: `r${key++}`,
              style: { border: 'none', borderTop: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.3))', margin: '16px 0' },
            }),
          )
          continue
        }
        if (/^\s*>/.test(line)) {
          flushParagraph()
          flushList()
          const quote = []
          while (index < lines.length && /^\s*>/.test(lines[index])) {
            quote.push(lines[index].replace(/^\s*>\s?/, ''))
            index++
          }
          index--
          blocks.push(
            h(
              'blockquote',
              {
                key: `q${key++}`,
                style: {
                  margin: '0 0 12px',
                  padding: '4px 12px',
                  borderLeft: '3px solid var(--dsw-alias-border-l2, rgba(127,127,127,.4))',
                  color: 'var(--dsw-alias-label-secondary, inherit)',
                },
              },
              inline(quote.join(' '), onLink, `q${key}`),
            ),
          )
          continue
        }
        const item = /^\s*(?:([-*+])|(\d+)\.)\s+(.*)$/.exec(line)
        if (item) {
          flushParagraph()
          const nextOrdered = item[2] !== undefined
          if (list.length > 0 && nextOrdered !== ordered) flushList()
          ordered = nextOrdered
          list.push(item[3])
          continue
        }
        flushList()
        paragraph.push(line)
      }
      flushParagraph()
      flushList()
      if (code !== null) blocks.push(h('pre', { key: `c${key++}`, style: styles.code }, code.join('\n')))
      return blocks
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

    function VaultPage({ t, openConfig }) {
      const [snapshot, setSnapshot] = React.useState(null)
      const [loadState, setLoadState] = React.useState('loading')
      const [error, setError] = React.useState(null)
      const [selected, setSelected] = React.useState(null)
      const [file, setFile] = React.useState(null)
      const [fileLoading, setFileLoading] = React.useState(false)
      const [query, setQuery] = React.useState('')
      const [collapsed, setCollapsed] = React.useState(() => new Set())
      const [editing, setEditing] = React.useState(false)
      const [draft, setDraft] = React.useState('')
      const [saving, setSaving] = React.useState(false)
      const [notice, setNotice] = React.useState(null)

      async function loadTree() {
        setLoadState('loading')
        setError(null)
        try {
          const value = await api('tree')
          setSnapshot(value)
          setLoadState('ready')
          if (!selected && value.files.length > 0) {
            const first =
              value.files.find((item) => item.kind === 'note') ?? value.files[0]
            void openFile(first.path)
          }
        } catch (cause) {
          setLoadState('error')
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      }

      async function openFile(path) {
        setSelected(path)
        setFile(null)
        setFileLoading(true)
        setEditing(false)
        setNotice(null)
        try {
          const value = await api('file', { path })
          setFile(value)
          setDraft(value.content)
        } catch (cause) {
          setNotice({ kind: 'error', text: cause instanceof Error ? cause.message : String(cause) })
        } finally {
          setFileLoading(false)
        }
      }

      React.useEffect(() => {
        void loadTree()
        // A single mount read; refresh is explicit.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [])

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
          const resolution = await api('resolve', { target, from: selected || undefined, kind })
          if (resolution.kind === 'resolved') {
            await openFile(resolution.path)
          } else if (resolution.kind === 'ambiguous') {
            setNotice({ kind: 'error', text: `${t('ambiguous')}: ${resolution.candidates.map((item) => item.path).join(', ')}` })
          } else {
            setNotice({ kind: 'error', text: t('missing') })
          }
        } catch (cause) {
          setNotice({ kind: 'error', text: cause instanceof Error ? cause.message : String(cause) })
        }
      }

      const save = async () => {
        if (!file) return
        setSaving(true)
        setNotice(null)
        try {
          const result = await api('write', {
            path: file.path,
            content: draft,
            expectedVersion: file.version,
          })
          setEditing(false)
          await loadTree()
          await openFile(file.path)
          setNotice({
            kind: result.indexed ? 'info' : 'error',
            text: result.warning ? `${t('saved')} (${result.warning})` : t('saved'),
          })
        } catch (cause) {
          setNotice({ kind: 'error', text: `${t('saveFailed')}: ${cause instanceof Error ? cause.message : String(cause)}` })
        } finally {
          setSaving(false)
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
          await openFile(normalized)
        } catch (cause) {
          setNotice({ kind: 'error', text: `${t('createFailed')}: ${cause instanceof Error ? cause.message : String(cause)}` })
        }
      }

      const refresh = async () => {
        await loadTree()
        if (selected) await openFile(selected)
      }

      if (loadState === 'loading' && snapshot === null) {
        return h('div', { style: styles.empty }, t('loading'))
      }
      if (loadState === 'error' && snapshot === null) {
        return h(
          'div',
          { style: styles.empty },
          h('p', { style: styles.error }, error || t('unconfigured')),
          h('div', { style: { display: 'flex', gap: '8px', justifyContent: 'center' } },
            openConfig ? h('button', { type: 'button', style: styles.primary, onClick: openConfig }, t('configure')) : null,
            h('button', { type: 'button', style: styles.button, onClick: () => void loadTree() }, t('retry')),
          ),
        )
      }

      const status = snapshot ? snapshot.status : null
      const ready = status && status.ready === true
      const preview = file ? stripFrontmatter(file.content) : ''
      const limited = preview.length > 200000
      const visible = file ? (limited ? preview.slice(0, 200000) : preview) : ''

      return h(
        'div',
        { style: styles.root },
        h(
          'header',
          { style: styles.header },
          h('div', { style: styles.heading },
            h('span', { style: styles.title }, t('title')),
            ready ? h(StatusLine, { t, status }) : h('span', { style: styles.status }, status ? status.phase : ''),
          ),
          h('input', {
            style: styles.search,
            type: 'search',
            value: query,
            placeholder: t('search'),
            disabled: !ready,
            onChange: (event) => setQuery(event.target.value),
          }),
          h('button', { type: 'button', style: styles.button, onClick: () => void refresh(), disabled: !ready }, t('refresh')),
          h('button', { type: 'button', style: styles.button, onClick: () => void createNote(), disabled: !ready }, t('newNote')),
        ),
        h(
          'div',
          { style: styles.body },
          h(
            'aside',
            { style: styles.tree },
            !ready
              ? h('div', { style: styles.empty },
                  h(
                    'p',
                    null,
                    status && status.configError
                      ? status.configError.message
                      : status && status.lastError
                        ? status.lastError.message
                        : t('unconfigured'),
                  ),
                  openConfig ? h('button', { type: 'button', style: styles.primary, onClick: openConfig }, t('configure')) : null,
                  h('button', { type: 'button', style: styles.button, onClick: () => void loadTree() }, t('retry')),
                )
              : filtered !== null
                ? filtered.length === 0
                  ? h('div', { style: styles.empty }, t('noMatch'))
                  : filtered.map((item) =>
                      h('button', {
                        key: item.path,
                        type: 'button',
                        title: item.path,
                        style: { ...styles.file, ...(selected === item.path ? styles.activeFile : {}) },
                        onClick: () => void openFile(item.path),
                      }, item.path),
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
                      onOpen: (path) => void openFile(path),
                    }),
          ),
          h(
            'main',
            { style: styles.content },
            notice ? h('p', { style: { ...styles.notice, ...(notice.kind === 'error' ? styles.error : {}) } }, notice.text) : null,
            !file
              ? h('div', { style: styles.empty },
                  h('p', null, t('emptyFile')),
                  snapshot && snapshot.tags.length > 0
                    ? h('div', { style: { display: 'flex', gap: '6px', justifyContent: 'center', flexWrap: 'wrap' } }, snapshot.tags.slice(0, 20).map((tag) => tagButton(tag, () => setQuery(`tag:${tag}`))))
                    : null,
                )
              : h(
                  'article',
                  null,
                  h(
                    'div',
                    { style: { display: 'flex', gap: '12px', alignItems: 'flex-start', marginBottom: '12px' } },
                    h('div', { style: { flex: '1 1 auto', minWidth: 0 } },
                      h('h1', { style: { margin: '0 0 4px', fontSize: '22px' } }, file.metadata.title),
                      h('div', { style: { ...styles.muted, fontSize: '11px', wordBreak: 'break-all' } }, file.path),
                      file.metadata.tags.length > 0
                        ? h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' } }, file.metadata.tags.map((tag) => tagButton(tag, () => setQuery(`tag:${tag}`))))
                        : null,
                    ),
                    h('div', { style: { display: 'flex', gap: '8px' } },
                      editing
                        ? [
                            h('button', { key: 'save', type: 'button', style: styles.primary, disabled: saving, onClick: () => void save() }, saving ? t('saving') : t('save')),
                            h('button', { key: 'cancel', type: 'button', style: styles.button, disabled: saving, onClick: () => { setDraft(file.content); setEditing(false) } }, t('cancel')),
                          ]
                        : h('button', { type: 'button', style: styles.button, onClick: () => { setDraft(file.content); setEditing(true) } }, t('edit')),
                    ),
                  ),
                  editing
                    ? h('textarea', {
                        style: styles.textarea,
                        value: draft,
                        spellCheck: false,
                        onChange: (event) => setDraft(event.target.value),
                      })
                    : h(
                        'div',
                        null,
                        limited ? h('p', { style: styles.muted }, t('previewLimit')) : null,
                        renderMarkdown(visible, (target, kind) => void follow(target, kind)),
                      ),
                ),
          ),
          h(
            'aside',
            { style: styles.meta },
            file
              ? h(
                  'div',
                  null,
                  h('section', { style: styles.section },
                    h('h2', { style: styles.sectionTitle }, t('metadata')),
                    h('div', { style: { display: 'grid', gap: '6px', fontSize: '12px' } },
                      h('div', null, `${t('size')}: ${file.size}`),
                      h('div', null, `${t('version')}: ${file.version}`),
                      h('div', { style: { wordBreak: 'break-all' } }, `${t('hash')}: ${file.contentHash}`),
                    ),
                    h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' } }, file.metadata.tags.length > 0 ? file.metadata.tags.map((tag) => tagButton(tag, () => setQuery(`tag:${tag}`))) : h('span', { style: styles.muted }, t('noTags'))),
                    file.metadata.aliases.length > 0
                      ? h('div', { style: { marginTop: '10px', fontSize: '12px' } }, h('div', { style: styles.sectionTitle }, t('aliases')), file.metadata.aliases.map((alias) => h('div', { key: alias }, alias)))
                      : null,
                  ),
                  h('section', { style: styles.section },
                    h('h2', { style: styles.sectionTitle }, t('headings')),
                    file.metadata.headings.length === 0
                      ? h('span', { style: styles.muted }, '—')
                      : file.metadata.headings.map((heading, index) => h('div', { key: index, style: { paddingLeft: `${(heading.level - 1) * 12}px`, fontSize: '12px', marginBottom: '3px' } }, `${heading.text} `, h('span', { style: styles.muted }, `L${heading.line}`))),
                  ),
                  h('section', { style: styles.section },
                    h('h2', { style: styles.sectionTitle }, t('frontmatter')),
                    h('pre', { style: styles.code }, JSON.stringify(file.metadata.frontmatter, null, 2)),
                  ),
                  h('section', { style: styles.section },
                    h('h2', { style: styles.sectionTitle }, t('backlinks')),
                    file.backlinks.length === 0
                      ? h('span', { style: styles.muted }, t('noBacklinks'))
                      : file.backlinks.map((backlink) =>
                          h('button', {
                            key: backlink.source,
                            type: 'button',
                            style: { ...styles.file, padding: 0, marginBottom: '4px', color: 'var(--dsw-alias-brand-primary, #0f766e)' },
                            onClick: () => void openFile(backlink.source),
                          }, `${backlink.source} (${backlink.links.length})`),
                        ),
                  ),
                  h('section', { style: styles.section },
                    h('h2', { style: styles.sectionTitle }, t('outgoing')),
                    file.outgoing.length === 0
                      ? h('span', { style: styles.muted }, t('noOutgoing'))
                      : file.outgoing.map((link, index) =>
                          h('button', {
                            key: `${index}:${link.targetRaw}`,
                            type: 'button',
                            style: { ...styles.file, padding: 0, marginBottom: '4px', color: link.targetPath ? 'var(--dsw-alias-brand-primary, #0f766e)' : 'var(--dsw-alias-label-secondary, inherit)' },
                            onClick: () => void follow(link.targetRaw, link.kind),
                          }, `${link.kind === 'embed' ? '📎 ' : ''}${link.targetPath || link.targetRaw}${link.anchor ? `#${link.anchor}` : ''}`),
                        ),
                  ),
                )
              : h('div', { style: styles.empty }, t('emptyFile')),
          ),
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'vault-browser: locale')
        const openConfig = () => {
          const nav = ctx.get ? ctx.get('pluginNavigation') : undefined
          if (nav && typeof nav.openBundle === 'function') {
            nav.openBundle('dsh-vault-index')
          }
        }

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL, order: 30, label: () => 'Vault' },
            VaultIcon,
          ),
        )
        ctx.slots.inject('main', () =>
          ctx.slots.register(
            { name: 'main', key: PANEL, locale: NS },
            (props) => h(VaultPage, { ...props, openConfig }),
          ),
        )
      },
    }
  },
})
