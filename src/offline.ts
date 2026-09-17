import { Notice } from './components/Notice.ts'

export function registerOfflineApp(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, {
    scope: import.meta.env.BASE_URL,
    updateViaCache: 'none',
  }).then(async (registration) => {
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
