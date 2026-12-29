## 注意事项

- 每次改动完成后，都必须创建一个对应的 Git commit, 方便后续追踪和回滚
- 每次确认 PR 合并成功后，切换到目标分支并同步最新提交，自动删除该 PR 的本地和远程源分支，无需再次询问。保留主分支和任何含有未合并改动的分支，核实清理结果并说明跳过的原因。
- 如果有功能变动，修改 README.md 文件，使其符合代码实现

## 代码主线与核心状态速查

详细的函数签名、状态字段说明与任务导航见 [代码结构、核心状态与函数速查指引](docs/code-guide.md) 与 [架构与功能开发指南](docs/architecture.md)。

- **启动主线（`src/main.ts` → `src/App.ts`）**：`main.ts` 只负责恢复上次 Vault 或展示 `vaultGate.ts`、串行关闭旧 `App` 并创建新 `App`。一个 `App` 实例固定绑定唯一 `VaultAdapter` / `Vault`，通过唯一的 `app.start()` 顺序组装服务，通过 `app.close()` 统一保存未落盘编辑器、刷新配置与索引归档并逆序释放资源。
- **`App` 持有的核心状态**：
  - 存储与协调：`app.vault`（统一文件 I/O 与内存文件树 `fileMap`/`root`）、`app.fileManager`（创建/移动/重命名/删除文件及双链改写、打开标签页路径同步）。
  - 索引与缓存：`app.metadataCache`（`initialized` 首次就绪标志、`path → CachedMetadata`、双链/标签/属性查询、增量归档）。
  - 界面与交互：`app.workspace`（左/中/右布局树、标签页与 `View` 实例生命周期）、`app.commands`（全局命令与快捷键）、`app.settings`（插件设置页注册表）、`app.dragManager`（拖拽载荷与放置路由）。
  - 配置与外观：`app.config`（随库 `.cnote/settings.json`，经 `app.updateConfig(patch)` 更新）、`app.deviceSettings`（本机 `localStorage`，经 `app.updateDeviceSettings(patch)` 更新）、`app.appearance`（主题覆盖与 `.cnote/backgrounds/*` 背景图生命周期）。
  - 插件系统：`app.pluginManager`（核心/可选/外部动态插件启停与依赖管理），跨插件服务通过 `app.registerPluginApi(id, api)` / `app.getPluginApi(id)` 通信。
- **UI 调度统一走 `Workspace`（`src/workspace/`）**：
  - 打开文件：`app.workspace.openFile(path, target?)`（自动按扩展名选视图、同路径去重、优先复用可见未固定且干净的同类型页）。
  - 打开单例功能面板：`app.workspace.openView(type, title, state?)`（已打开则聚焦，否则新建主区标签）。
  - 挂载左右侧栏辅助面板：`app.workspace.ensureSidebarLeaf('left' | 'right', { type, title, state? })`（自动就地替换初始占位页或后台追加，不抢焦点）。
  - 视图层次：`Component` → `View` → `ItemView`（通用面板）→ `FileView`（只读文件）→ `EditableFileView` → `TextFileView`（带防抖自动保存与哈希冲突保护的文本编辑器基类）。已挂载标签页在切页时通过 `hidden`/`inert` 原位保活 DOM。

## 架构与开发约定

- 新增或调整功能前，阅读 [架构与功能开发指南](docs/architecture.md) 与 [代码结构、核心状态与函数速查指引](docs/code-guide.md)；外部动态插件相关改动还需阅读 [插件开发规范](docs/plugin-development.md)。以当前代码和用户明确要求为准，架构变化时同步维护文档。
- App 负责组装服务和生命周期；具体功能放在对应服务或插件中，避免持续向 App 添加业务实现或透传包装方法。不要为了小功能进行无关的大规模重构。
- 数据能力与界面插件分离：标签、链接、属性、列表等共享解析和索引不随可选界面插件关闭。新增共享数据能力应由核心服务提供。
- 文件读写通过 Vault；业务层不区分本地文件系统和 OPFS。需要协调页面、索引和引用更新的重命名/移动操作通过 FileManager；打开文件、切换视图和挂载侧栏统一通过 Workspace。改写已有正文时使用 `expectedContentHash` 版本校验，避免覆盖并发修改。
- 新内置插件通过自身 `plugin.ts` 调用 `app.registerPlugin()` 注册，不在 App 中逐个导入实现。内置插件声明精简 `manifest` 并直接使用 `this.app` 与 `Plugin` 基类注册方法；`.cnote/plugins/*` 外部动态插件执行完整 `manifest.json` 权限校验并使用 `ctx`（`PluginContext` SDK）。所有事件、视图、扩展和计时器必须通过 `register(dispose)` 清理，异步任务尊重 `signal` 取消信号。
- metadata 消费者初始化前显示加载状态；首次就绪检查 `initialized`，聚合和双链视图监听 `resolved`。调用 `resolveLink(target, sourcePath)` 时传入来源笔记路径以支持相对链接。不要每次界面刷新都扫描全库，也不要在索引更新队列内部等待 `whenSettled()`。
- CM6 新语法与数据提取放在 `src/lib/cm6/` 共享解析层，显示与交互放在独立编辑器扩展（`src/plugins/core/editor/cm6/` 或插件扩展）。后台解析不依赖 DOM 或渲染库；可选扩展通过 `registerEditorExtension` 接入，明确 `main/embed/both` 与 `previewOnly` 作用范围。
- CM6 显示效果使用 Decoration/Widget，不为视觉效果修改原文。文档修改采用最小 transaction，保护选区、滚动位置和撤销行为；Widget 尽量复用 DOM，避免闪动与焦点丢失。
- 配置按作用范围分别使用 `app.config`（Vault 设置）、`app.deviceSettings`（设备设置）或插件 `loadData/saveData` API，不另造平行的持久化机制。样式优先复用主题变量并限定作用范围。
- 按改动风险完成必要验证：纯逻辑/索引用相关测试，快捷键优先级、光标、滚动和 Widget 行为用真实浏览器验证。文档改动无需运行无关测试；未验证的部分应明确说明。
