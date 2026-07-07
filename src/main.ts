import './workspace/workspace.css'
import { Workspace } from './workspace/Workspace.ts'

const app = document.querySelector<HTMLDivElement>('#app')!
app.innerHTML = ''
const workspace = new Workspace(window.localStorage)
app.appendChild(workspace.el)
