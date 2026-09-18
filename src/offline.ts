import { Notice } from './components/Notice.ts'

export function registerOfflineApp(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, {
    scope: import.meta.env.BASE_URL,
    updateViaCache: 'none',
  }).then(async (registration) => {
    let updateNotice: Notice | undefined
    const announceUpdate = () => {
      if (registration.waiting && registration.active && !updateNotice?.isShown()) {
        updateNotice = new Notice('新版本已就绪。请先保存编辑内容，再关闭本应用的所有标签页并重新打开以完成更新。', 0)
      }
    }
    announceUpdate()
    registration.addEventListener('updatefound', () => {
      const installing = registration.installing
      installing?.addEventListener('statechange', () => {
        if (installing.state === 'installed') announceUpdate()
      })
    })
    const firstInstall = !registration.active
    if (firstInstall) {
      await navigator.serviceWorker.ready
      new Notice('应用已准备好离线使用，已下载的文件可在断网后打开')
    }
  }).catch((error) => {
    console.error('Offline app setup failed:', error)
    new Notice('离线应用缓存未能启用，请联网后重试')
  })
}
