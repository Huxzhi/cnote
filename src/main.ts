import './workspace/workspace.css'
import { createWorkspace } from './workspace/workspace.ts'

const app = document.querySelector<HTMLDivElement>('#app')!
const ws = createWorkspace(app, window.localStorage)
ws.setStatusBar('left', 'cnote workspace')
ws.setStatusBar('right', '就绪')
