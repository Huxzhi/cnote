import { Plugin } from '../plugins.ts'

export class ExcalidrawPlugin extends Plugin {
  static manifest = {
    id: 'excalidraw',
    name: 'Excalidraw',
    description: '渲染和编辑 Excalidraw 绘图文件。',
  }

  async onload(): Promise<void> {
    // Excalidraw 依赖浏览器环境，延迟到插件加载时再引入。
    const { ExcalidrawView } = await import('./excalidrawView.ts')
    this.registerView(
      'excalidraw',
      (leaf) =>
        new ExcalidrawView(leaf, {
          getVault: () => this.app.getVault(),
          setStatus: (text) => this.app.workspace.setStatusBar('right', text),
        }),
    )
    this.registerFileViewType('excalidraw', 'excalidraw')
    this.registerFileViewType('excalidraw.md', 'excalidraw')
  }
}
