// =====================================================================
// 事件基础设施 — 类型化事件基类与生命周期容器（插件系统的地基）。
// =====================================================================

// 事件表请用 type 别名声明（interface 没有隐式索引签名，不满足 Record 约束）。
const LOG_EVENT_NOTIFICATIONS = import.meta.env?.DEV === true

export class Events<T extends Record<string, (...args: any[]) => void>> {
  private listeners = new Map<keyof T, Set<T[keyof T]>>()

  /** 订阅；返回退订函数 */
  on<K extends keyof T>(name: K, listener: T[K]): () => void {
    let set = this.listeners.get(name)
    if (!set) {
      set = new Set()
      this.listeners.set(name, set)
    }
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }

  /** 派发；对快照迭代，监听器可在回调中安全退订自己 */
  protected trigger<K extends keyof T>(
    name: K,
    ...args: Parameters<T[K]>
  ): void {
    const set = this.listeners.get(name)
    if (LOG_EVENT_NOTIFICATIONS) {
      console.log(
        '[cnote:event]',
        this.constructor.name,
        String(name),
        `listeners=${set?.size ?? 0}`,
        ...args,
      )
    }
    if (!set) return
    for (const listener of [...set]) {
      ;(listener as (...a: Parameters<T[K]>) => void)(...args)
    }
  }
}
