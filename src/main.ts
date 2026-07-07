import './workspace/workspace.css'
import { PaneTree } from './workspace/PaneTree.ts'
import { createLeaf, createTabs, createSplit } from './workspace/paneModel.ts'

const root = createSplit('horizontal', [
  createSplit('vertical', [createTabs([createLeaf('A')]), createTabs([createLeaf('B')])]),
  createTabs([createLeaf('C')]),
])

const tree = new PaneTree({ root, onChange: (r) => console.log('tree changed', r) })
document.querySelector<HTMLDivElement>('#app')!.appendChild(tree.el)
