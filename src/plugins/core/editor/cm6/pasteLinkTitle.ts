import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { ViewPlugin } from '@codemirror/view'
import { detectFrontmatter } from '../../../../lib/cm6/frontmatterState.ts'

export function pastedWebUrl(text: string): string | null {
  if (!/^https?:\/\/[^\s<>]+$/i.test(text)) return null
  try {
    const url = new URL(text)
    return url.hostname && !url.username && !url.password ? url.href : null
  } catch { return null }
}

export function titledMarkdownLink(title: string, url: string): string {
  const label = title.replace(/\s+/g, ' ').trim().slice(0, 300)
    .replace(/[\\`*_[\]<>!~=$|]/g, '\\$&')
  const destination = url.replace(/[<>\\]/g, char => encodeURIComponent(char))
  return `[${label}](<${destination}>)`
}

export function canTitlePastedLink(state: EditorState, from: number, to: number): boolean {
  const fm = detectFrontmatter(state)
  if (fm && from < fm.blockTo) return false
  for (let node = syntaxTree(state).resolveInner(from, 1); node; node = node.parent!) {
    if (/^(FencedCode|CodeBlock|InlineCode|HTMLBlock|HTMLTag|Link|Autolink|Image|WikiLink|WikiEmbed|LinkReference|.*Math.*)$/.test(node.name)) return false
  }
  // Don't wrap a URL pasted into an existing bare URL.
  return (from === 0 || /[\s([{]/.test(state.sliceDoc(from - 1, from)))
    && (to === state.doc.length || /[\s)\]},;!?。；，！？]/.test(state.sliceDoc(to, to + 1)))
}

async function fetchTitle(url: string, signal: AbortSignal): Promise<string | null> {
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
  if (!response.ok || !/\b(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get('content-type') ?? '')) return null
  const reader = response.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder()
  let html = '', size = 0
  try {
    while (size < 256 * 1024) {
      const { done, value } = await reader.read()
      if (done) break
      const remaining = 256 * 1024 - size
      html += decoder.decode(value.subarray(0, remaining), { stream: true })
      size += value.length
      if (/<\/head\s*>/i.test(html)) break
    }
  } finally { await reader.cancel().catch(() => {}) }
  html += decoder.decode()
  const document = new DOMParser().parseFromString(html, 'text/html')
  return document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim()
    || document.querySelector('title')?.textContent?.trim()
    || document.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim() || null
}

interface PendingTitle { from: number; to: number; text: string; controller: AbortController }

/** Also handles the editor context menu, which dispatches input.paste transactions. */
export function pasteLinkTitleExtension(enabled: () => boolean) {
  return ViewPlugin.define(view => {
    const pending = new Set<PendingTitle>()
    let alive = true
    const start = async (job: PendingTitle, url: string) => {
      const timer = setTimeout(() => job.controller.abort(), 8000)
      try {
        const title = await fetchTitle(url, job.controller.signal)
        if (!title || !alive || !pending.has(job) || !enabled() || view.state.readOnly
          || view.state.sliceDoc(job.from, job.to) !== job.text
          || !canTitlePastedLink(view.state, job.from, job.to)) return
        pending.delete(job)
        view.dispatch({ changes: { from: job.from, to: job.to, insert: titledMarkdownLink(title, url) }, userEvent: 'input.link-title' })
      } catch { /* Offline, CORS, timeout: retain the pasted URL. */ }
      finally { clearTimeout(timer); pending.delete(job) }
    }
    return {
      update(update) {
        for (const tr of update.transactions) {
          for (const job of pending) {
            let touched = false
            tr.changes.iterChangedRanges((from, to) => {
              if (from < job.to && to > job.from) touched = true
            })
            if (touched || !enabled()) { job.controller.abort(); pending.delete(job); continue }
            job.from = tr.changes.mapPos(job.from, 1)
            job.to = tr.changes.mapPos(job.to, -1)
          }
          if (!enabled() || tr.state.readOnly || !tr.isUserEvent('input.paste')) continue
          tr.changes.iterChanges((_a, _b, from, to, inserted) => {
            const text = inserted.toString()
            const url = pastedWebUrl(text)
            if (!url || !canTitlePastedLink(tr.state, from, to) || pending.size >= 8) return
            const job = { from, to, text, controller: new AbortController() }
            pending.add(job)
            // Never dispatch while CM6 is processing an update.
            void Promise.resolve().then(() => { if (alive && pending.has(job)) return start(job, url) })
          })
        }
      },
      destroy() { alive = false; for (const job of pending) job.controller.abort(); pending.clear() },
    }
  })
}
