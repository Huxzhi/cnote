import '@excalidraw/excalidraw/index.css'
import { App } from './App.ts'
import './components/Notice.css'
import './plugins/excalidraw/excalidraw.css'
import './views/views.css'
import './workspace/layout.css'

const appRoot = document.querySelector<HTMLDivElement>('#app')!
const app = new App(appRoot)

void app.start()
