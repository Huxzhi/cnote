export default {
  activate(ctx) {
    const { ItemView } = ctx.sdk
    const views = new Set()
    class TagSummary extends ItemView {
      constructor(leaf) {
        super(leaf)
        views.add(this)
        this.register(() => views.delete(this))
        this.render()
      }
      getViewType() { return 'tag-summary:summary' }
      getDisplayText() { return '标签概览' }
      render() { this.contentEl.textContent = ctx.metadata.initialized ? ctx.metadata.getTags().join(' · ') || '暂无标签' : '正在初始化索引…' }
    }
    ctx.views.register('summary', leaf => new TagSummary(leaf))
    ctx.metadata.onResolved(() => { for (const view of views) view.render() })
    ctx.commands.register({ id:'open', name:'打开标签概览', callback:() => ctx.views.open('summary','标签概览') })
  }
}
