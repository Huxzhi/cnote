import { Plugin } from '../../plugins.ts'
import { BaseView } from './baseView.ts'

export class BasesPlugin extends Plugin {
  static manifest = {
    id: 'bases',
    name: 'Bases',
    description: '基于文件 metadata 的数据库列表与表格视图。',
  }

  onload(): void {
    this.registerView('base', (leaf) => new BaseView(leaf))
    this.registerFileViewType('base', 'base')
  }
}
