import { App } from './App.ts'
import './views/views.css'
import './workspace/workspace.css'

const appRoot = document.querySelector<HTMLDivElement>('#app')!
const app = new App(appRoot)

void app.start()
