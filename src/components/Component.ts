// 退订/清理函数的生命周期容器：unload 时逆序执行并清空，可复用。
// 将来插件继承它，this.register(events.on(...)) 即可在卸载时自动清理。
export class Component {
  private disposers: Array<() => void> = []

  register(dispose: () => void): void {
    this.disposers.push(dispose)
  }

  unload(): void {
    const toRun = this.disposers.splice(0).reverse()
    for (const dispose of toRun) {
      try { dispose() } catch (error) { console.error('Component cleanup failed:', error) }
    }
  }
}
