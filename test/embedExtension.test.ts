import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  extractMarkdownEmbedContent,
  resolveEmbedTarget,
} from '../src/plugins/core/editor/cm6/embedExtension.ts'

const resolveLink = (target: string) => {
  if (target === '待处理任务')
    return {
      kind: 'resolved' as const,
      path: 'tasks/待处理任务.md',
      via: 'stem' as const,
    }
  if (target === 'cover')
    return {
      kind: 'resolved' as const,
      path: 'assets/cover.png',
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
  assert.deepEqual(resolveEmbedTarget('cover|封面', resolveLink), {
    kind: 'image',
    path: 'assets/cover.png',
    alt: '封面',
  })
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
