import type { MetadataIndexingStatus } from '../metadata/metadataCache.ts'
import { Notice } from './Notice.ts'

/** UI-owned polling keeps presentation and timers outside MetadataCache. */
export function watchIndexingNotice(getStatus: () => MetadataIndexingStatus): () => void {
  let notice: Notice | null = null
  let startedAt: number | null = null
  let dismissed = false
  let lastMessage = ''
  const stop = () => {
    window.clearInterval(timer)
    notice?.hide()
    notice = null
  }
  const update = () => {
    const status = getStatus()
    if (status.phase === 'disposed') { stop(); return }
    if (status.phase === 'idle') {
      if (startedAt !== null && notice?.isShown() && !dismissed) {
        notice.setMessage(status.initialized ? '索引更新完成' : '索引更新已停止').setDuration(1800)
      }
      startedAt = null
      dismissed = false
      lastMessage = ''
      return
    }
    if (startedAt === null) {
      startedAt = Date.now()
      notice?.hide()
      notice = null
    }
    // Ordinary saves finish quickly. Do not flash a notification for each one.
    if (Date.now() - startedAt < 600 || dismissed) return
    if (notice && !notice.isShown()) { dismissed = true; return }
    const phase = status.phase === 'scanning' ? '扫描文件' : status.phase === 'resolving' ? '解析链接' : '更新数据'
    const message = `索引：${phase} · 待扫描 ${status.remainingScanFiles} · 更新任务 ${status.pendingUpdates} · 待解析来源 ${status.pendingLinkSources}`
    if (!notice) notice = new Notice(message, 0)
    else if (message !== lastMessage) notice.setMessage(message)
    lastMessage = message
  }
  const timer = window.setInterval(update, 250)
  update()
  return stop
}
