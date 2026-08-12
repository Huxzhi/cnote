import '@excalidraw/excalidraw/index.css'
import { App } from './App.ts'
import './components/Notice.css'
import './plugins/excalidraw/excalidraw.css'
import './plugins/global-graph/globalGraph.css'
import './settings/settings.css'
import './plugins/core/tags/tags.css'
import './views/views.css'
import './workspace/layout.css'

const appRoot = document.querySelector<HTMLDivElement>('#app')!
const app = new App(appRoot)

// 仅供本地开发时在浏览器控制台检查 workspace、metadata 等运行状态。
// import.meta.env.DEV 在生产构建中为 false，整个分支会被构建器移除。
if (import.meta.env.DEV) Object.assign(window, { cnoteApp: app })

void app.start()
