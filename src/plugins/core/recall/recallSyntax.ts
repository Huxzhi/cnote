export interface RecallConcept {
  kind: 'concept'
  from: number
  to: number
  markerFrom: number
  markerTo: number
}

export interface RecallCloze {
  kind: 'cloze'
  from: number
  to: number
  contentFrom: number
  contentTo: number
}

export type RecallItem = RecallConcept | RecallCloze

/**
 * 识别 Recall 语法。代码围栏、行内代码和文件头不会生成卡片；返回值使用
 * CM6 文档绝对偏移，因此渲染层不需要再次解析文本。
 */
export function parseRecallItems(document: string): RecallItem[] {
  const items: RecallItem[] = []
  let offset = 0
  let lineNumber = 0
  let frontmatter = false
  let fence: { marker: '`' | '~'; length: number } | null = null

  while (offset <= document.length) {
    const newline = document.indexOf('\n', offset)
    const rawEnd = newline === -1 ? document.length : newline
    const lineEnd = rawEnd > offset && document[rawEnd - 1] === '\r'
      ? rawEnd - 1
      : rawEnd
    const line = document.slice(offset, lineEnd)
    const trimmed = line.trim()

    if (lineNumber === 0 && trimmed === '---') {
      frontmatter = true
    } else if (frontmatter) {
      if (trimmed === '---' || trimmed === '...') frontmatter = false
    } else {
      const marker = fenceMarker(line)
      if (fence) {
        if (
          marker &&
          marker.marker === fence.marker &&
          marker.length >= fence.length
        ) fence = null
      } else if (marker) {
        fence = marker
      } else {
        parseRecallLine(line, offset, items)
      }
    }

    if (newline === -1) break
    offset = newline + 1
    lineNumber++
  }

  return items.sort((left, right) => left.from - right.from || left.to - right.to)
}

function parseRecallLine(
  line: string,
  offset: number,
  items: RecallItem[],
): void {
  const codeRanges = inlineCodeRanges(line)
  const delimiter = findOutsideRanges(line, ' :: ', codeRanges)
  let concept: RecallConcept | null = null
  if (delimiter >= 0) {
    const question = line.slice(0, delimiter).trim()
    const rawAnswerFrom = delimiter + 4
    const answer = line.slice(rawAnswerFrom).trim()
    if (question && answer) {
      const leading = line.slice(rawAnswerFrom).search(/\S/)
      const trailing = line.slice(rawAnswerFrom).match(/\s*$/)?.[0].length ?? 0
      const from = offset + rawAnswerFrom + Math.max(0, leading)
      const to = offset + line.length - trailing
      concept = {
        kind: 'concept',
        from,
        to,
        markerFrom: offset + delimiter + 1,
        markerTo: offset + delimiter + 3,
      }
      items.push(concept)
    }
  }

  for (const cloze of findClozes(line, offset, codeRanges)) {
    if (
      concept &&
      cloze.from < concept.to &&
      cloze.to > concept.from
    ) continue
    items.push(cloze)
  }
}

function findClozes(
  line: string,
  offset: number,
  codeRanges: readonly TextRange[],
): RecallCloze[] {
  const clozes: RecallCloze[] = []
  let cursor = 0
  while (cursor < line.length - 1) {
    const open = findOutsideRanges(line, '==', codeRanges, cursor)
    if (open < 0) break
    const close = findOutsideRanges(line, '==', codeRanges, open + 2)
    if (close < 0) break
    if (line.slice(open + 2, close).trim()) {
      clozes.push({
        kind: 'cloze',
        from: offset + open,
        to: offset + close + 2,
        contentFrom: offset + open + 2,
        contentTo: offset + close,
      })
    }
    cursor = close + 2
  }
  return clozes
}

interface TextRange {
  from: number
  to: number
}

function inlineCodeRanges(line: string): TextRange[] {
  const ranges: TextRange[] = []
  let index = 0
  while (index < line.length) {
    if (line[index] !== '`' || isEscaped(line, index)) {
      index++
      continue
    }
    let length = 1
    while (line[index + length] === '`') length++
    const marker = '`'.repeat(length)
    const close = line.indexOf(marker, index + length)
    if (close < 0) break
    ranges.push({ from: index, to: close + length })
    index = close + length
  }
  return ranges
}

function findOutsideRanges(
  text: string,
  needle: string,
  ranges: readonly TextRange[],
  from = 0,
): number {
  let index = text.indexOf(needle, from)
  while (index >= 0) {
    if (
      !isEscaped(text, index) &&
      !ranges.some((range) => index < range.to && index + needle.length > range.from)
    ) return index
    index = text.indexOf(needle, index + needle.length)
  }
  return -1
}

function isEscaped(text: string, index: number): boolean {
  let slashes = 0
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor--)
    slashes++
  return slashes % 2 === 1
}

function fenceMarker(
  line: string,
): { marker: '`' | '~'; length: number } | null {
  const match = /^\s*(`{3,}|~{3,})/.exec(line)
  if (!match) return null
  return {
    marker: match[1][0] as '`' | '~',
    length: match[1].length,
  }
}
