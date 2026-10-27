import { EditorState, type ChangeSpec, type Transaction } from '@codemirror/state'
import { ViewPlugin } from '@codemirror/view'

// Keep the persisted setting key for compatibility with existing vaults.
const punctuation: Readonly<Record<string, string>> = {
  '，': ',', '。': '.', '、': '/', '；': ';', '：': ':', '！': '!', '？': '?',
  '“': '"', '”': '"', '‘': "'", '’': "'",
  '【': '[', '】': ']', '〔': '[', '〕': ']',
  '「': '[', '」': ']', '『': '[', '』': ']',
  '《': '<', '》': '>', '〈': '<', '〉': '>',
  '￥': '$', '¥': '$', '—': '-', '…': '.',
}

function englishPunctuation(char: string): string | undefined {
  if (punctuation[char]) return punctuation[char]
  const code = char.charCodeAt(0) - 0xfee0
  // Full-width ASCII punctuation only, never Chinese text, letters or numbers.
  if ((code >= 0x21 && code <= 0x2f) || (code >= 0x3a && code <= 0x40)
    || (code >= 0x5b && code <= 0x60) || (code >= 0x7b && code <= 0x7e)) {
    return String.fromCharCode(code)
  }
}

export function bracketChanges(text: string, from: number, to: number): ChangeSpec[] {
  const changes: ChangeSpec[] = []
  const start = Math.max(0, from - 1)
  const fragment = text.slice(start, Math.min(text.length, to + 1))
  for (let i = 0; i < fragment.length - 1; i++) {
    if (fragment[i] !== fragment[i + 1]) continue
    const replacement = englishPunctuation(fragment[i]!)
    if (!replacement) continue
    const at = start + i
    // Chinese square brackets are a shortcut for wiki-link delimiters.
    const insert = fragment[i] === '【' || fragment[i] === '】' ? replacement.repeat(2) : replacement
    if (at < to && at + 2 > from) changes.push({ from: at, to: at + 2, insert })
    i++
  }
  return changes
}

function typedChanges(tr: Transaction): ChangeSpec[] {
  const result = new Map<number, ChangeSpec>()
  const text = tr.newDoc.toString()
  tr.changes.iterChangedRanges((_a, _b, from, to) => {
    if (from === to) return
    for (const change of bracketChanges(text, from, to)) result.set((change as { from: number }).from, change)
  })
  return [...result.values()]
}

function hasPairedInput(tr: Transaction): boolean {
  let paired = false
  tr.changes.iterChanges((_a, _b, _from, _to, inserted) => {
    // Some IMEs insert both delimiters, then move the DOM caret between them.
    // Let that selection update finish before shortening the inserted text.
    if (/【】|〔〕|「」|『』|（）|［］|｛｝|《》|〈〉|“”|‘’/.test(inserted.toString())) paired = true
  })
  return paired
}

export function chineseBracketsExtension(enabled: () => boolean) {
  return [EditorState.transactionFilter.of(tr => {
    if (!enabled() || tr.startState.readOnly || !tr.docChanged || !tr.isUserEvent('input.type') || tr.isUserEvent('input.type.compose') || hasPairedInput(tr)) return tr
    const changes = typedChanges(tr)
    return changes.length ? [tr, { changes, sequential: true }] : tr
  }), ViewPlugin.define(view => {
    let pending: { from: number; to: number } | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    let alive = true
    let composing = false
    const finish = () => {
      timer = null
      if (!alive || !pending) return
      if (composing || view.composing) { timer = setTimeout(finish, 20); return }
      const range = pending
      pending = null
      if (!enabled() || view.state.readOnly) return
      const changes = bracketChanges(view.state.doc.toString(), range.from, range.to)
      if (changes.length) view.dispatch({ changes, userEvent: 'input.type' })
    }
    const schedule = () => { if (timer === null) timer = setTimeout(finish, 20) }
    const compositionStart = () => { composing = true }
    const compositionEnd = () => { composing = false; schedule() }
    view.contentDOM.addEventListener('compositionstart', compositionStart)
    view.contentDOM.addEventListener('compositionend', compositionEnd)
    return {
      update(update) {
        for (const tr of update.transactions) {
          if (pending) pending = { from: tr.changes.mapPos(pending.from, -1), to: tr.changes.mapPos(pending.to, 1) }
          if (tr.docChanged && tr.isUserEvent('input.type') && (tr.isUserEvent('input.type.compose') || hasPairedInput(tr))) {
            tr.changes.iterChangedRanges((_a, _b, from, to) => {
              pending = { from: Math.min(pending?.from ?? from, from), to: Math.max(pending?.to ?? to, to) }
            })
            schedule()
          }
        }
      },
      destroy() {
        alive = false
        if (timer !== null) clearTimeout(timer)
        view.contentDOM.removeEventListener('compositionstart', compositionStart)
        view.contentDOM.removeEventListener('compositionend', compositionEnd)
      },
    }
  })]
}
