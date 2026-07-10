import './workspace/workspace.css'
import './views/views.css'
import { App } from './app.ts'

const appRoot = document.querySelector<HTMLDivElement>('#app')!
const app = new App(appRoot)

void app.start()
