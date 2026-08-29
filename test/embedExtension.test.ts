import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  extractMarkdownEmbedContent,
  resolveEmbedTarget,
} from '../src/plugins/core/editor/cm6/embedExtension.ts'

const resolveLink = (target: string) => {
  if (target === '待处理任务.md')
    return {
      kind: 'resolved' as const,
      path: 'tasks/待处理任务.md',
      via: 'stem' as const,
    }
  if (target === 'cover.png')
    return {
      kind: 'resolved' as const,
      path: 'assets/cover.png',
      via: 'stem' as const,
    }
  if (target === 'Board.canvas')
    return {
      kind: 'resolved' as const,
      path: 'boards/Board.canvas',
      via: 'stem' as const,
    }
  if (target === 'Sketch.excalidraw')
    return {
      kind: 'resolved' as const,
      path: 'drawings/Sketch.excalidraw',
      via: 'stem' as const,
    }
  return { kind: 'missing' as const }
}

test('resolves markdown embeds, aliases, anchors, and same-file anchors', () => {
  assert.deepEqual(resolveEmbedTarget('待处理任务', resolveLink), {
    kind: 'markdown',
    path: 'tasks/待处理任务.md',
    anchor: undefined,
    label: '待处理任务',
  })
  assert.deepEqual(
    resolveEmbedTarget(
      '待处理任务#今天|今日任务',
      resolveLink,
    ),
    {
      kind: 'markdown',
      path: 'tasks/待处理任务.md',
      anchor: '今天',
      label: '今日任务',
    },
  )
  assert.deepEqual(
    resolveEmbedTarget(
      '#^task-list',
      resolveLink,
      'tasks/当前.md',
    ),
    {
      kind: 'markdown',
      path: 'tasks/当前.md',
      anchor: '^task-list',
      label: '当前 › ^task-list',
    },
  )
  assert.deepEqual(resolveEmbedTarget('cover.png|封面', resolveLink), {
    kind: 'image',
    path: 'assets/cover.png',
    alt: '封面',
  })
})

test('extensionless embeds only resolve as markdown files', () => {
  const requested: string[] = []
  const resolve = (target: string) => {
    requested.push(target)
    return resolveLink(target)
  }

  assert.equal(resolveEmbedTarget('cover', resolve), null)
  assert.deepEqual(requested, ['cover.md'])
})

test('registered FileViews render inside markdown embeds', () => {
  assert.deepEqual(
    resolveEmbedTarget(
      'Board.canvas|看板',
      resolveLink,
      undefined,
      (path) => path.endsWith('.canvas') ? 'canvas' : null,
    ),
    {
      kind: 'view',
      path: 'boards/Board.canvas',
      viewType: 'canvas',
      label: '看板',
    },
  )
  assert.equal(
    resolveEmbedTarget('Board.canvas', resolveLink, undefined, () => null),
    null,
  )
  assert.deepEqual(
    resolveEmbedTarget(
      'Sketch.excalidraw',
      resolveLink,
      undefined,
      () => 'excalidraw',
    ),
    {
      kind: 'view',
      path: 'drawings/Sketch.excalidraw',
      viewType: 'excalidraw',
      label: 'Sketch.excalidraw',
    },
  )
  assert.deepEqual(
    resolveEmbedTarget('cover.png', resolveLink, undefined, () => 'image'),
    {
      kind: 'view',
      path: 'assets/cover.png',
      viewType: 'image',
      label: 'cover.png',
    },
  )
  assert.deepEqual(
    resolveEmbedTarget(
      '待处理任务',
      resolveLink,
      undefined,
      () => 'markdown',
    ),
    {
      kind: 'view',
      path: 'tasks/待处理任务.md',
      viewType: 'markdown',
      label: '待处理任务',
    },
  )
  assert.deepEqual(
    resolveEmbedTarget(
      '待处理任务#今天',
      resolveLink,
      undefined,
      () => 'markdown',
    ),
    {
      kind: 'markdown',
      path: 'tasks/待处理任务.md',
      anchor: '今天',
      label: '待处理任务 › 今天',
    },
  )
})

test('full-note embeds hide frontmatter', () => {
  const result = extractMarkdownEmbedContent(
    [
      '---',
      'status: active',
      '---',
      '',
      '# Tasks',
      '',
      '- [ ] one',
    ].join('\n'),
  )
  assert.deepEqual(result, {
    content: '# Tasks\n\n- [ ] one',
    found: true,
  })
})

test('heading embeds include descendants and stop at a peer heading', () => {
  const result = extractMarkdownEmbedContent(
    [
      '# Inbox',
      'ignore',
      '## Today',
      '- [ ] first',
      '### Details',
      'text',
      '## Tomorrow',
      '- [ ] second',
    ].join('\n'),
    'Today',
  )
  assert.deepEqual(result, {
    content: '## Today\n- [ ] first\n### Details\ntext',
    found: true,
  })
})

test('block embeds remove the block id and preserve its paragraph', () => {
  const result = extractMarkdownEmbedContent(
    [
      '# Tasks',
      '',
      '- [ ] first',
      '  continuation ^task-list',
      '',
      'after',
    ].join('\n'),
    '^task-list',
  )
  assert.deepEqual(result, {
    content: '- [ ] first\n  continuation',
    found: true,
  })
  assert.deepEqual(
    extractMarkdownEmbedContent('# Tasks', 'missing'),
    { content: '', found: false },
  )
})
