import { syntaxTree } from '@codemirror/language'
import { StateField } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import type { SyntaxNodeRef } from '@lezer/common'
import type { ListItem } from '../../metadata/types.ts'
import { extractHeadings } from './headingsField.ts'

// 字段值允许包含一个或多个完整 wiki link，例如
// `[project:: [[回国日期统计]]]`；内层 `]]` 不能提前结束外层字段。
const INLINE_FIELD_RE = /\[([^\]\n]+?)::\s*((?:\[\[[^\]\n]*\]\]|[^\]\n])*)\]/g
// 复选框：[ ] / [x] / [/] / [>] 等任意单字符状态；允许其后无空格（空任务 [ ]）
const CHECKBOX_RE = /^\[(.)\]\s*(.*)$/
// 信号字符：单个 ASCII 标点/符号 + 至少一个空格 + 正文
const SIGNIFIER_RE = /^([\x21-\x2F\x3A-\x40\x5B-\x60\x7B-\x7E])\s+(.*)$/
// 行内标签（复用 inlineTagsField 的模式）
const TAG_RE = /(?<!\S)#([a-zA-Z_一-龥][a-zA-Z0-9_一-龥/-]*)/g

const TASK_LINE_RE = /^\s*[-*+] \[.\] /

/** 判定一行是否任务行（含非标准状态字符 [/] [>] [-] 等）。 */
export function isTaskLine(text: string): boolean {
  return TASK_LINE_RE.test(text)
}

function isoFromDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 今天加 days 天后的 YYYY-MM-DD（本地时区）。base 仅供测试注入。 */
export function offsetISO(days: number, base: Date = new Date()): string {
  const d = new Date(base)
  d.setDate(d.getDate() + days)
  return isoFromDate(d)
}

/** 今天的 YYYY-MM-DD。base 仅供测试注入。 */
export function todayISO(base: Date = new Date()): string {
  return offsetISO(0, base)
}

/** 下一个周一的 YYYY-MM-DD（今天是周一则 +7）。base 仅供测试注入。 */
export function nextMondayISO(base: Date = new Date()): string {
  const d = new Date(base)
  const delta = (8 - d.getDay()) % 7 || 7
  d.setDate(d.getDate() + delta)
  return isoFromDate(d)
}

const COMPLETION_FIELD_RE = / ?\[completion::[^\]\n]*\]/

/**
 * 勾选/取消勾选任务时对行尾的编辑。
 * - willCheck=true 且该行无 completion → 追加 ` [completion::<today>]`
 * - willCheck=false 且该行有 completion → 删除该片段（含前导空格），返回行内相对区间
 * 其余情况返回 {}（不改动）。区间 from/to 相对行首。
 */
export function completionLineEdit(
  lineText: string,
  willCheck: boolean,
  today: string,
): { append?: string; remove?: { from: number; to: number } } {
  if (willCheck) {
    if (COMPLETION_FIELD_RE.test(lineText)) return {}
    return { append: ` [completion::${today}]` }
  }
  const m = COMPLETION_FIELD_RE.exec(lineText)
  if (!m) return {}
  return { remove: { from: m.index, to: m.index + m[0].length } }
}

function parseInlineFields(text: string): { fields: Record<string, string>; visual: string } {
  const fields: Record<string, string> = {}
  INLINE_FIELD_RE.lastIndex = 0
  const visual = text.replace(INLINE_FIELD_RE, (_, key: string, val: string) => {
    fields[key.trim()] = val.trim()
    return ''
  }).replace(/\s+/g, ' ').trim()
  return { fields, visual }
}

function extractTagsFrom(text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  TAG_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = TAG_RE.exec(text)) !== null) {
    if (!seen.has(m[1])) {
      seen.add(m[1])
      out.push(m[1])
    }
  }
  return out
}

function buildListItem(node: SyntaxNodeRef, state: EditorState): ListItem {
  // 找 ListMark 子节点 → symbol 与标记结束位置
  let markFrom = node.from
  let markTo = node.from
  const cur = node.node.cursor()
  if (cur.firstChild()) {
    do {
      if (cur.name === 'ListMark') {
        markFrom = cur.from
        markTo = cur.to
        break
      }
    } while (cur.nextSibling())
  }
  const symbol = state.doc.sliceString(markFrom, markTo)
  const markLine = state.doc.lineAt(markTo)
  const content = state.doc.sliceString(markTo, markLine.to).replace(/^\s+/, '')

  let status: string | null = null
  let signifier: string | null = null
  let rawBody = content
  const cm = CHECKBOX_RE.exec(content)
  if (cm) {
    status = cm[1]
    rawBody = cm[2]
  } else {
    const sm = SIGNIFIER_RE.exec(content)
    if (sm) {
      signifier = sm[1]
      rawBody = sm[2]
    }
  }

  const { fields, visual } = parseInlineFields(rawBody)
  const endLine = state.doc.lineAt(Math.max(markTo, node.to - 1)).number

  return {
    kind: status !== null ? 'task' : signifier !== null ? 'bujo' : 'list',
    text: rawBody.trim(),
    visual,
    line: markLine.number - 1,
    lineCount: Math.max(1, endLine - markLine.number + 1),
    heading: null,
    parent: null,
    children: [],
    symbol,
    signifier,
    status,
    checked: status === 'x' || status === 'X',
    fields,
    tags: extractTagsFrom(rawBody),
  }
}

function extractLists(state: EditorState): ListItem[] {
  const candidates: Array<{ item: ListItem; from: number; to: number }> = []
  const itemLines = new Set<number>()
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name === 'FencedCode' || node.name === 'CodeBlock') return false
      if (node.name !== 'ListItem') return
      const item = buildListItem(node, state)
      // `- -  内容` 是一条带 `-` signifier 的 BuJo 条目。Lezer 还会把
      // 第二个 `-` 解释成同一行的嵌套 ListItem；一行只保留外层语义项。
      if (itemLines.has(item.line)) return
      itemLines.add(item.line)
      candidates.push({ item, from: node.from, to: node.to })
    },
  })
  const headings = extractHeadings(state)
  let headingIndex = -1
  for (const candidate of candidates) {
    while (
      headingIndex + 1 < headings.length &&
      headings[headingIndex + 1].from < candidate.from
    ) headingIndex++
    candidate.item.heading = headingIndex >= 0
      ? headings[headingIndex].text
      : null
  }
  const items = candidates.map(({ item }) => item)
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index]
    for (let parentIndex = index - 1; parentIndex >= 0; parentIndex--) {
      const parent = candidates[parentIndex]
      if (
        parent.item.line !== candidate.item.line &&
        parent.from <= candidate.from &&
        parent.to >= candidate.to
      ) {
        candidate.item.parent = parent.item.line
        parent.item.children.push(candidate.item)
        break
      }
    }
  }
  items.sort((a, b) => a.line - b.line)
  return items
}

export const listsField = StateField.define<ListItem[]>({
  create: extractLists,
  update(items, tr) {
    if (tr.docChanged) return extractLists(tr.state)
    return items
  },
})
