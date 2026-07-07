import './workspace/workspace.css'
import { Region } from './workspace/Region.ts'
import { DEFAULT_ROOT_STATE, getActiveWorkspace } from './workspace/state.ts'

const ws = getActiveWorkspace(DEFAULT_ROOT_STATE)
const app = document.querySelector<HTMLDivElement>('#app')!
app.style.display = 'flex'
app.style.height = '100vh'

const left = new Region({ kind: 'left', initial: ws.left, onChange: (s) => console.log('left changed', s) })
const main = new Region({ kind: 'main', initial: ws.main, onChange: (s) => console.log('main changed', s) })
const right = new Region({ kind: 'right', initial: ws.right, onChange: (s) => console.log('right changed', s) })

app.append(left.el, main.el, right.el)
