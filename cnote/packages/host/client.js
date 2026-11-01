/**
 * Client half of dsh-vault-index: the configuration page for the `vault-index`
 * row. DSH's Plugins page only renders configuration a plugin registers; it
 * does not generate a form from Host `Config` automatically.
 *
 * The page is intentionally dependency-free beyond React: inputs use the
 * shared theme tokens, edits go through the row form's revisioned `mutate`
 * path, and a directory picker is used when the Client exposes `uiWorkspace`.
 */
window.__ModuleLoader__.load({
  id: 'cnote-host',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'cnoteIndexConfig'
    const ROW_KEY = 'cnote#cnote-host'

    const zh = {
      title: 'cnote-host',
      intro: '扫描并索引 cnote 库，提供查询和受版本保护的文本读写；屏蔽路径不会出现在索引或文件 API 中。',
      vaultPath: 'cnote 根目录',
      vaultPathHint: '填写绝对路径；留空表示未配置。',
      browse: '浏览…',
      exclude: '排除索引路径',
      excludeHint: '按路径段匹配，逗号分隔；支持 * 和 ?。',
      blockedPaths: '屏蔽路径',
      blockedPathsHint: '命中后索引、读取和写入都拒绝；逗号分隔，支持 * 和 ?。',
      watchMode: '变更检测',
      watchAuto: '自动',
      watchDirectories: '目录监听',
      watchPoll: '轮询',
      watchOff: '关闭（仅手动刷新）',
      debounceMs: '合并窗口（毫秒）',
      pollIntervalMs: '轮询间隔（毫秒）',
      maxFiles: '文件数上限',
      maxNoteBytes: '单篇正文上限（字节）',
      maxDirectoryWatchers: '目录监听上限',
      parseImageDimensions: '读取图片尺寸',
      save: '保存',
      saving: '保存中…',
      saved: '已保存，索引会立即更新。',
      saveFailed: '保存失败，请检查配置或稍后重试。',
      noChanges: '没有需要保存的修改。',
      loading: '正在读取配置…',
      unavailable: '配置暂不可用。',
      readonly: '当前 profile 不允许写入配置。',
      unconfigured: '尚未配置 cnote 路径',
      configured: '已配置',
      invalidNumber: '请输入有效数字：{field}',
      reset: '恢复当前值',
    }

    const en = {
      title: 'cnote-host',
      intro: 'Scan and index the cnote library, then serve queries plus version-guarded text reads and writes. Blocked paths never reach the index or file API.',
      vaultPath: 'cnote root',
      vaultPathHint: 'Absolute path; leave empty for unconfigured.',
      browse: 'Browse…',
      exclude: 'Index-excluded paths',
      excludeHint: 'Matched by path segment, comma-separated; * and ? are supported.',
      blockedPaths: 'Blocked paths',
      blockedPathsHint: 'Index, reads and writes are refused here; comma-separated, * and ? are supported.',
      watchMode: 'Change detection',
      watchAuto: 'Auto',
      watchDirectories: 'Directory watchers',
      watchPoll: 'Polling',
      watchOff: 'Off (manual refresh only)',
      debounceMs: 'Debounce (ms)',
      pollIntervalMs: 'Poll interval (ms)',
      maxFiles: 'Maximum files',
      maxNoteBytes: 'Maximum note bytes',
      maxDirectoryWatchers: 'Directory watcher limit',
      parseImageDimensions: 'Read image dimensions',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Saved; the index updates immediately.',
      saveFailed: 'Save failed. Check the values and try again.',
      noChanges: 'Nothing to save.',
      loading: 'Reading configuration…',
      unavailable: 'Configuration is unavailable.',
      readonly: 'This profile does not allow configuration writes.',
      unconfigured: 'cnote path not configured',
      configured: 'Configured',
      invalidNumber: 'Enter a valid number: {field}',
      reset: 'Reset to current',
    }

    const styles = {
      wrap: {
        display: 'grid',
        gap: '14px',
        maxWidth: '640px',
        color: 'var(--dsw-alias-label-primary, inherit)',
        fontSize: '13px',
      },
      intro: {
        margin: 0,
        color: 'var(--dsw-alias-label-secondary, inherit)',
        lineHeight: 1.6,
      },
      field: { display: 'grid', gap: '6px' },
      label: { fontWeight: 600 },
      hint: {
        margin: 0,
        color: 'var(--dsw-alias-label-secondary, inherit)',
        fontSize: '12px',
        lineHeight: 1.5,
      },
      input: {
        width: '100%',
        boxSizing: 'border-box',
        padding: '7px 10px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.35))',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-base, transparent)',
        color: 'inherit',
        font: 'inherit',
        outline: 'none',
      },
      row: { display: 'flex', gap: '8px', alignItems: 'center' },
      pathRow: { display: 'flex', gap: '8px', alignItems: 'stretch' },
      grow: { flex: '1 1 auto', minWidth: 0 },
      button: {
        padding: '7px 14px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.35))',
        borderRadius: '8px',
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      primary: {
        padding: '7px 16px',
        border: '1px solid transparent',
        borderRadius: '8px',
        background: 'var(--dsw-alias-brand-primary, #3b82f6)',
        color: '#fff',
        font: 'inherit',
        fontWeight: 600,
        cursor: 'pointer',
      },
      error: { color: 'var(--dsw-alias-state-error-primary, #d33)' },
      success: { color: 'var(--dsw-alias-state-success-primary, #18794e)' },
      idle: { color: 'var(--dsw-alias-label-secondary, inherit)' },
      grid2: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
        gap: '12px',
      },
      check: { display: 'flex', gap: '8px', alignItems: 'center' },
      actions: { display: 'flex', gap: '8px', alignItems: 'center' },
    }

    function toDraft(value) {
      const source = value !== null && typeof value === 'object' ? value : {}
      return {
        vaultPath: typeof source.vaultPath === 'string' ? source.vaultPath : '',
        exclude: Array.isArray(source.exclude) ? source.exclude.join(', ') : '',
        blockedPaths: Array.isArray(source.blockedPaths)
          ? source.blockedPaths.join(', ')
          : '',
        watchMode:
          source.watchMode === 'directories' ||
          source.watchMode === 'poll' ||
          source.watchMode === 'off'
            ? source.watchMode
            : 'auto',
        debounceMs: numberOr(source.debounceMs, 300),
        pollIntervalMs: numberOr(source.pollIntervalMs, 5000),
        maxFiles: numberOr(source.maxFiles, 50000),
        maxNoteBytes: numberOr(source.maxNoteBytes, 2097152),
        maxDirectoryWatchers: numberOr(source.maxDirectoryWatchers, 256),
        parseImageDimensions: source.parseImageDimensions !== false,
      }
    }

    function numberOr(value, fallback) {
      return typeof value === 'number' && Number.isFinite(value) ? value : fallback
    }

    function splitExclude(value) {
      return value
        .split(/[,\n]/)
        .map((item) => item.trim())
        .filter((item) => item !== '')
    }

    function sameList(a, b) {
      return a.length === b.length && a.every((value, index) => value === b[index])
    }

    function validateDraft(draft, t) {
      const fields = [
        ['debounceMs', draft.debounceMs, 100, 5000],
        ['pollIntervalMs', draft.pollIntervalMs, 1000, 300000],
        ['maxFiles', draft.maxFiles, 1, 200000],
        ['maxNoteBytes', draft.maxNoteBytes, 1024, 67108864],
        ['maxDirectoryWatchers', draft.maxDirectoryWatchers, 0, 4096],
      ]
      for (const [field, value, min, max] of fields) {
        if (!Number.isFinite(value) || value < min || value > max) {
          return t('invalidNumber', { field: t(field) })
        }
      }
      return null
    }

    function buildOps(current, draft) {
      const source = current !== null && typeof current === 'object' ? current : {}
      const ops = []
      const vaultPath = draft.vaultPath.trim()
      if (vaultPath !== (typeof source.vaultPath === 'string' ? source.vaultPath : '')) {
        ops.push({ op: 'set', path: ['vaultPath'], value: vaultPath })
      }
      const exclude = splitExclude(draft.exclude)
      const currentExclude = Array.isArray(source.exclude) ? source.exclude : []
      if (!sameList(exclude, currentExclude)) {
        ops.push({ op: 'set', path: ['exclude'], value: exclude })
      }
      const blocked = splitExclude(draft.blockedPaths)
      const currentBlocked = Array.isArray(source.blockedPaths)
        ? source.blockedPaths
        : []
      if (!sameList(blocked, currentBlocked)) {
        ops.push({ op: 'set', path: ['blockedPaths'], value: blocked })
      }
      if (draft.watchMode !== source.watchMode) {
        ops.push({ op: 'set', path: ['watchMode'], value: draft.watchMode })
      }
      for (const field of [
        'debounceMs',
        'pollIntervalMs',
        'maxFiles',
        'maxNoteBytes',
        'maxDirectoryWatchers',
      ]) {
        if (draft[field] !== source[field]) {
          ops.push({ op: 'set', path: [field], value: draft[field] })
        }
      }
      if (draft.parseImageDimensions !== (source.parseImageDimensions !== false)) {
        ops.push({
          op: 'set',
          path: ['parseImageDimensions'],
          value: draft.parseImageDimensions,
        })
      }
      return ops
    }

    function Summary({ t, form }) {
      const value = form && form.state ? form.state.value : undefined
      const path =
        value !== null && typeof value === 'object' && typeof value.vaultPath === 'string'
          ? value.vaultPath
          : ''
      return h(
        'span',
        { style: { color: 'var(--dsw-alias-label-secondary, inherit)' } },
        path ? `${t('configured')}: ${path}` : t('unconfigured'),
      )
    }

    function ConfigForm({ t, form, pickDirectory }) {
      const snapshot = form && form.state
      const [draft, setDraft] = React.useState(() =>
        toDraft(snapshot ? snapshot.value : undefined),
      )
      const [dirty, setDirty] = React.useState(false)
      const [saving, setSaving] = React.useState(false)
      const [picking, setPicking] = React.useState(false)
      const [message, setMessage] = React.useState(null)

      const status = snapshot ? snapshot.status : 'loading'

      React.useEffect(() => {
        if (!snapshot || snapshot.status !== 'ready' || dirty) return
        setDraft(toDraft(snapshot.value))
      }, [
        snapshot ? snapshot.status : 'loading',
        snapshot ? snapshot.revision : -1,
        snapshot ? snapshot.value : undefined,
        dirty,
      ])

      if (!form || !snapshot) {
        return h('p', { style: styles.idle }, t('unavailable'))
      }
      if (status === 'loading') {
        return h('p', { style: styles.idle }, t('loading'))
      }
      if (status === 'unavailable') {
        return h('p', { style: styles.idle }, t('unavailable'))
      }

      const disabled = !snapshot.writable || saving
      const change = (field, value) => {
        setDraft((current) => ({ ...current, [field]: value }))
        setDirty(true)
        setMessage(null)
      }
      const numberChange = (field) => (event) => {
        const value = event.target.value === '' ? 0 : Number(event.target.value)
        change(field, Number.isFinite(value) ? value : 0)
      }

      const save = async () => {
        const invalid = validateDraft(draft, t)
        if (invalid) {
          setMessage({ kind: 'error', text: invalid })
          return
        }
        const ops = buildOps(snapshot.value, draft)
        if (ops.length === 0) {
          setMessage({ kind: 'idle', text: t('noChanges') })
          return
        }
        setSaving(true)
        setMessage(null)
        try {
          const accepted = await form.mutate(ops, snapshot.revision)
          if (accepted) {
            setDirty(false)
            setDraft(
              toDraft({
                ...(snapshot.value || {}),
                ...draft,
                exclude: splitExclude(draft.exclude),
                blockedPaths: splitExclude(draft.blockedPaths),
              }),
            )
            setMessage({ kind: 'success', text: t('saved') })
          } else {
            setMessage({ kind: 'error', text: t('saveFailed') })
          }
        } catch (error) {
          setMessage({
            kind: 'error',
            text: error instanceof Error ? error.message : t('saveFailed'),
          })
        } finally {
          setSaving(false)
        }
      }

      const browse = async () => {
        if (!pickDirectory) return
        setPicking(true)
        try {
          const picked = await pickDirectory()
          if (typeof picked === 'string' && picked !== '') {
            change('vaultPath', picked)
          }
        } catch {
          // The picker is optional; a cancellation or unavailable provider is silent.
        } finally {
          setPicking(false)
        }
      }

      const field = (label, control, hint) =>
        h(
          'label',
          { style: styles.field },
          h('span', { style: styles.label }, label),
          control,
          hint ? h('span', { style: styles.hint }, hint) : null,
        )

      return h(
        'div',
        { style: styles.wrap },
        h('p', { style: styles.intro }, t('intro')),
        !snapshot.writable ? h('p', { style: styles.error }, t('readonly')) : null,
        field(
          t('vaultPath'),
          h(
            'span',
            { style: styles.pathRow },
            h('input', {
              style: { ...styles.input, ...styles.grow },
              type: 'text',
              value: draft.vaultPath,
              disabled,
              spellCheck: false,
              placeholder: 'C:\\Users\\me\\notes',
              onChange: (event) => change('vaultPath', event.target.value),
            }),
            pickDirectory
              ? h(
                  'button',
                  {
                    type: 'button',
                    style: styles.button,
                    disabled: disabled || picking,
                    onClick: browse,
                  },
                  picking ? t('loading') : t('browse'),
                )
              : null,
          ),
          t('vaultPathHint'),
        ),
        field(
          t('exclude'),
          h('input', {
            style: styles.input,
            type: 'text',
            value: draft.exclude,
            disabled,
            spellCheck: false,
            onChange: (event) => change('exclude', event.target.value),
          }),
          t('excludeHint'),
        ),
        field(
          t('blockedPaths'),
          h('input', {
            style: styles.input,
            type: 'text',
            value: draft.blockedPaths,
            disabled,
            spellCheck: false,
            onChange: (event) => change('blockedPaths', event.target.value),
          }),
          t('blockedPathsHint'),
        ),
        field(
          t('watchMode'),
          h(
            'select',
            {
              style: styles.input,
              value: draft.watchMode,
              disabled,
              onChange: (event) => change('watchMode', event.target.value),
            },
            h('option', { value: 'auto' }, t('watchAuto')),
            h('option', { value: 'directories' }, t('watchDirectories')),
            h('option', { value: 'poll' }, t('watchPoll')),
            h('option', { value: 'off' }, t('watchOff')),
          ),
        ),
        h(
          'div',
          { style: styles.grid2 },
          field(
            t('debounceMs'),
            h('input', {
              style: styles.input,
              type: 'number',
              min: 100,
              max: 5000,
              value: draft.debounceMs,
              disabled,
              onChange: numberChange('debounceMs'),
            }),
          ),
          field(
            t('pollIntervalMs'),
            h('input', {
              style: styles.input,
              type: 'number',
              min: 1000,
              max: 300000,
              value: draft.pollIntervalMs,
              disabled,
              onChange: numberChange('pollIntervalMs'),
            }),
          ),
          field(
            t('maxFiles'),
            h('input', {
              style: styles.input,
              type: 'number',
              min: 1,
              max: 200000,
              value: draft.maxFiles,
              disabled,
              onChange: numberChange('maxFiles'),
            }),
          ),
          field(
            t('maxNoteBytes'),
            h('input', {
              style: styles.input,
              type: 'number',
              min: 1024,
              max: 67108864,
              value: draft.maxNoteBytes,
              disabled,
              onChange: numberChange('maxNoteBytes'),
            }),
          ),
          field(
            t('maxDirectoryWatchers'),
            h('input', {
              style: styles.input,
              type: 'number',
              min: 0,
              max: 4096,
              value: draft.maxDirectoryWatchers,
              disabled,
              onChange: numberChange('maxDirectoryWatchers'),
            }),
          ),
        ),
        h(
          'label',
          { style: styles.check },
          h('input', {
            type: 'checkbox',
            checked: draft.parseImageDimensions,
            disabled,
            onChange: (event) =>
              change('parseImageDimensions', event.target.checked),
          }),
          h('span', null, t('parseImageDimensions')),
        ),
        h(
          'div',
          { style: styles.actions },
          h(
            'button',
            {
              type: 'button',
              style: styles.primary,
              disabled: disabled,
              onClick: save,
            },
            saving ? t('saving') : t('save'),
          ),
          h(
            'button',
            {
              type: 'button',
              style: styles.button,
              disabled: disabled || !dirty,
              onClick: () => {
                setDraft(toDraft(snapshot.value))
                setDirty(false)
                setMessage(null)
              },
            },
            t('reset'),
          ),
          message
            ? h(
                'span',
                {
                  style:
                    message.kind === 'error'
                      ? styles.error
                      : message.kind === 'success'
                        ? styles.success
                        : styles.idle,
                },
                message.text,
              )
            : null,
        ),
      )
    }

    function ConfigPage(props) {
      const { t, view, form } = props
      if (view === 'summary') return h(Summary, { t, form })
      return h(ConfigForm, { t, form, pickDirectory: props.pickDirectory })
    }

    /**
     * Adapter for the Settings tab: the shared config form owns the subscription,
     * so this page only needs to turn its controller into the same `{ state,
     * mutate }` shape the Plugins row page passes.
     */
    function ControllerPage({ t, controller, pickDirectory }) {
      const state = React.useSyncExternalStore(
        (listener) => controller.subscribe(listener),
        () => controller.getSnapshot(),
        () => controller.getSnapshot(),
      )
      const form = React.useMemo(
        () => ({
          state,
          mutate: (ops, revision) => controller.mutate(ops, revision),
        }),
        [state, controller],
      )
      return h(ConfigForm, { t, form, pickDirectory })
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'cnote-index: locale')
        const workspace = ctx.get ? ctx.get('uiWorkspace') : undefined
        const pickDirectory =
          workspace && typeof workspace.pickDirectory === 'function'
            ? () => workspace.pickDirectory()
            : null
        const rowKeys = [ROW_KEY, 'cnote-host#cnote-host']
        ctx.slots.inject('plugins.row.config', () => {
          const disposers = rowKeys.map((key) =>
            ctx.slots.register(
              {
                name: 'plugins.row.config',
                key,
                locale: NS,
              },
              (props) => h(ConfigPage, { ...props, pickDirectory }),
            ),
          )
          return () => {
            for (const dispose of disposers) {
              if (typeof dispose === 'function') dispose()
            }
          }
        })

        // Same revisioned form, exposed as a Settings → Plugins tab so the
        // configuration is reachable even when the Plugins page is not open.
        const forms = ctx.get ? ctx.get('configForms') : undefined
        if (forms && typeof forms.get === 'function') {
          const controller = forms.get('cnote-host')
          ctx.slots.inject('settings.plugins.tab', () =>
            ctx.slots.register(
              {
                name: 'settings.plugins.tab',
                id: 'cnote-host',
                order: 20,
                label: () => 'cnote-host',
                locale: NS,
              },
              (props) =>
                h(ControllerPage, { ...props, controller, pickDirectory }),
            ),
          )
        }
      },
    }
  },
})
