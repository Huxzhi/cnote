# 项目架构与功能开发指南

本文记录当前实现的职责边界及新增功能的推荐方式。架构调整后应同步更新；插件接口细节以 [插件开发规范](plugin-development.md) 和当前类型定义为准。

| 开发指南分册 | 可查阅的约定 |
| --- | --- |
| [代码结构、核心状态与函数速查指引](code-guide.md) | `main → App → Workspace → View` 调用链、各核心类持有的状态字段意义、常用公开函数速查表 |
| [运行时、存储与索引](runtime.md) | App 启停顺序、Vault 读写与版本校验、MetadataCache 事件和归档、OPFS 同步、构建与测试 |
| [工作区与 Markdown 编辑器](workspace-editor.md) | 文件打开与标签复用、View 状态与嵌入、输入与预览、自动保存、主题变量 |
| [内置插件与扩展点](builtin-plugins.md) | 视图与命令注册、菜单事件、Projects 与 Tasks 的数据来源、Base 表达式 |
| [插件开发规范](plugin-development.md) | manifest、权限与依赖声明、SDK 接口、动态加载与卸载 |

## 1. 总体结构

Cnote 是 TypeScript + Vite 的浏览器笔记应用。Vault 统一文件访问，MetadataCache 管理解析及索引，Workspace 管理标签页、分屏与视图，插件提供功能，Markdown 编辑器基于 CodeMirror 6。

一个 `App` 实例固定绑定一个 `Vault`：所有核心运行服务（`Vault`、`VaultConfigStore`、`MetadataCache`、`Workspace`、`FileManager`、`CommandManager`、`SettingsRegistry`、`PluginManager`）都从 `App.start()` 这一条单一主线按顺序组装，所有 UI 视图注册、文件打开、单例面板切换和侧栏挂载统一通过 `app.workspace` 调度与响应。文件观察和首次索引在插件激活前启动，工作区挂载到 DOM 后再安排周期维护。

| 位置 | 职责 |
| --- | --- |
| `src/main.ts` | 应用入口、样式加载、Vault 选择与启动 |
| `src/App.ts` | 服务组装、统一启动/关闭、`config`/`deviceSettings`/`appearance` 与运行生命周期连接 |
| `src/vault/` | 文件读写门面、目录树、文件变化事件、Vault 配置 |
| `src/vault/adapters/` | 本地文件系统、OPFS 和远端文件来源的底层实现 |
| `src/fileManager.ts` | 重命名、移动、删除及关联页面/引用的协调 |
| `src/metadata/` | 解析缓存、链接解析、反链、标签、属性等索引 |
| `src/lib/cm6/` | 编辑器与后台共用的 Markdown 语法及数据提取 |
| `src/workspace/` | 标签页、分屏、布局持久化、视图生命周期 |
| `src/components/` | 视图基类、菜单、弹窗、通知等共享组件 |
| `src/plugins/` | 插件管理器、注册与动态加载、SDK、具体功能 |
| `src/plugins/core/editor/cm6/` | Markdown 编辑快捷键、装饰、Widget、实时预览 |
| `src/settings/` | 设置界面、控件、Vault/设备配置；`VaultAppearance` 加载外观、管理背景图片并释放对象 URL |
| `src/theme.ts`、`src/themeExtension.ts` | 主题及可配置样式变量 |
| `test/`、`scripts/` | 单元/集成测试和浏览器验证工具 |

```mermaid
flowchart TD
  App[App 组装与生命周期] --> Vault[Vault 文件接口]
  App --> Metadata[MetadataCache 解析与索引]
  App --> Workspace[Workspace 工作区]
  App --> Plugins[插件管理器]
  Vault --> Local[本地适配器]
  Vault --> OPFS[OPFS 适配器]
  Vault -->|文件变化| Metadata
  Metadata -->|数据与事件| Plugins
  Plugins -->|注册视图| Workspace
  Plugins -->|注册扩展| CM6[CM6 编辑器]
```

## 2. 典型流程

- **保存笔记**：编辑器产生修改 → TextFileView 保存流程 → Vault 带版本校验写入 → MetadataCache 接收解析结果或处理文件变化 → 订阅者刷新。编辑器已解析的数据可以交给索引，避免重复读取正文。
- **重命名/移动**：FileManager 读取设置，必要时检查入链并询问 → 准备引用修改 → Vault 执行操作 → 成功后改写引用 → 索引与打开页面响应。文件操作与引用改写不是跨文件原子事务，部分失败须明确报告，不能伪装成完整成功。
- **双链路径**：`metadata/wikiLinkPath.ts` 统一处理短链、库根路径和显式相对路径；重命名计划基于操作后的文件树检查重名。调用 `MetadataCache.resolveLink(target, sourcePath)` 时应传入实际来源笔记，尤其是嵌入和反链上下文；相对链接的增量索引使用解析后的库内路径作为依赖键。
- **聚合界面**：MetadataCache 提供基础数据 → 查询逻辑过滤、排序 → View 展示。关闭标签或任务界面，不应关闭其他功能需要的基础数据解析。
- **Markdown 渲染**：共享 Parser 识别语法 → CM6 StateField/ViewPlugin 生成 Decoration/Widget → 交互通过 transaction 更新文档或选区。

## 3. 新功能放在哪里

| 功能类型 | 推荐实现 |
| --- | --- |
| 字数统计、收藏、阅读进度、汇总面板 | 独立插件，消费现有服务 |
| 新 Markdown 语法及显示 | 共享语法解析 + 独立 CM6 渲染扩展 |
| 重命名附件、批量移动等关联文件操作 | FileManager 或专门的协调服务，Vault 执行读写 |
| 多插件共享的新索引 | 独立数据能力/核心服务，界面通过接口读取 |
| 新同步服务或存储后端 | 同步模块、远端来源或 VaultAdapter 实现 |
| 新文件格式预览 | 注册文件类型与 View |
| 标签页、分屏或布局行为 | Workspace |
| 主题与视觉调整 | 主题变量和限定范围的 CSS |

先检查现有服务是否已有能力，再增加接口；不要在插件中另建文件树、标签解析器或链接索引。

## 4. 插件的推荐组织

参考 `src/plugins/tasks/` 的职责拆分：

```text
src/plugins/my-feature/
├── plugin.ts          # 注册入口
├── myFeaturePlugin.ts # 生命周期、命令、API 和视图注册
├── myFeatureView.ts   # UI
├── myFeatureQuery.ts  # 查询、过滤等纯逻辑
├── myFeatureData.ts   # 配置类型、默认值和迁移
└── myFeature.css      # 有作用范围的样式
```

按实际复杂度拆分，不要求小功能创建所有文件。计算、DOM 操作和文件写入应有明确边界。

内置插件由 `src/plugins/discoverPlugins.ts` 通过 `import.meta.glob` 发现 `plugin.ts`。例如：

```ts
import type { App } from '../../App.ts'
import { MyFeaturePlugin } from './myFeaturePlugin.ts'

export default function register(app: App): void {
  app.registerPlugin(MyFeaturePlugin, { order: 50 })
}
```

- 内置 TypeScript 插件声明精简 `manifest`（`id`、`name`、`description` 及可选 `defaultEnabled`、`dependencies`），通过 `this.app` 与 `Plugin` 基类的注册辅助方法（`registerView`、`registerFileViewType`、`addCommand`、`addRibbonIcon`、`registerEditorExtension` 等）接入系统；视图打开与侧栏挂载统一调用 `this.app.workspace.openFile()`、`openView()` 或 `ensureSidebarLeaf()`。
- 外部动态插件（`.cnote/plugins/<id>/`）声明完整 `manifest.json` 权限、路径范围和依赖，运行时通过注入的 `ctx`（`PluginContext` SDK）受控访问宿主能力。
- 其他事件与计时器通过 `register(dispose)` 清理；异步工作检查 `signal`，不得在卸载后操作界面。
- 插件配置通过 `loadData/saveData`（外部插件为 `ctx.data`）保存。
- core 是启动政策，不是绕过依赖与清理规则的理由。

外部插件位于 Vault 的 `.cnote/plugins/<id>/`，使用 `manifest.json`、单文件 ES module `main.js` 和可选 `styles.css`。运行时不编译 TypeScript，也不解析 npm 依赖；共享 CM6 从 SDK 获取，不打包第二份。具体格式、授权和 API 见插件开发规范。

当前动态插件是可信 host JavaScript。权限声明和 SDK 检查不是不可信代码的安全沙箱，不应作隔离承诺。

## 5. 数据消费与文件操作

初始化前先创建 UI、显示加载状态。聚合插件推荐（内置插件用 `this.register(this.app.metadataCache.on('resolved', refresh))`，外部插件用 `ctx.metadata`）：

```ts
ctx.metadata.onResolved(refresh)
if (ctx.metadata.initialized) refresh()
```

`refresh` 是插件自己的刷新函数，应处理其异步错误与卸载状态。

- 单文件内容更新可用 `onChanged`；双链与聚合统计优先使用 `onResolved`。
- `initialized` 仅表示首次初始化完成，后续增量更新期间仍为 true。
- `whenReady` 等待首次就绪；`whenSettled` 等待当前队列稳定，都不是主动全库扫描命令。
- 不在索引处理内部等待自身队列，不在每次 UI 刷新时重新扫描 Vault。
- 普通读写通过 Vault/SDK；协调式重命名和移动通过 FileManager；打开文件通过 Workspace。
- 改写已有内容应使用读取快照的 `expectedContentHash`，冲突时不覆盖新内容。
- 文件树中存在文件不代表正文已下载。OPFS 远端文件需要处理下载状态和离线失败。

## 6. CM6 扩展开发

推荐遵循“语法识别 → 状态/数据 → 显示 → 操作”的分工：

| 机制 | 用途 |
| --- | --- |
| Parser | 识别语法，供编辑器和后台数据解析复用 |
| StateField | 保存随 transaction 变化的状态或装饰 |
| ViewPlugin | 视口、DOM 测量与视图相关逻辑 |
| Decoration / Widget | 隐藏标记、渲染公式和任务框等 |
| Command / Keymap | 输入、快捷键和结构化编辑 |

- 后台解析保持无 DOM，不依赖 KaTeX 等显示库；CSS 放在浏览器入口加载。
- 可选功能通过 `extensionRegistry.ts` 注册，明确 `main/embed/both` 作用范围，并处理 `previewOnly`。
- 编辑、只读预览和预览复制复用显示规则，避免分别维护语法替换实现。
- 视觉缩进、自动折行和标记隐藏不应改写 Markdown 文本。
- 用最小 transaction 修改文本，保留选区、滚动和合理的撤销行为。
- Widget 使用 `eq/updateDOM` 保持稳定；复用 DOM 时，事件处理器必须使用最新位置和状态。
- CM6 块级 Widget 不使用外边距提供间距，避免其盒外空间干扰高度估算和滚动定位；间距放在 Widget 内部，用 padding 或内部布局实现。
- 验证快捷键实际优先级，特别是列表 Enter/Tab、补全菜单和表格编辑之间的交互。
- 不直接从 CM6 当前视口 DOM 推断整篇内容；编辑器有虚拟化，全文操作需覆盖全部文档。

## 7. 设置和主题

- 随 Vault 共享的功能偏好放在 Vault 配置中。
- 浏览器自身行为和设备授权使用设备设置。
- 插件专用配置使用插件数据 API，提供默认值和旧配置迁移。
- 设置修改应明确是立即生效、下次打开生效还是仅作为新页面默认值。
- 使用已有 Setting、PathInput 等控件，避免重复实现目录补全和设置行。
- 样式复用主题变量，使用插件/组件前缀，避免全局选择器影响其他功能。

## 8. 后续优化方向

以下是建议，不表示已经完成，也不要求为每次小改动顺带重构：

1. 将 FileManager 内的引用检测、修改计划和写入执行提取为独立纯函数模块，保留流程协调入口。
2. 持续将新的渲染能力放入独立 CM6 扩展，控制 `livePreviewExtension.ts` 的体积。
3. 新增数据能力先定义消费者接口和增量更新方式，再实现面板，避免重复扫描。

## 9. 完成一次改动

1. 明确层级和现有扩展点，保持范围与用户需求一致。
2. 实现业务逻辑、持久化、必要的生命周期清理及错误处理。
3. 按风险验证：纯逻辑与索引用测试；光标、焦点、快捷键和 Widget 用浏览器操作验证；构建依赖变更检查生产构建。
4. 功能变更同步 README 中面向用户的介绍和截图；函数签名、事件时序、持久化细节及兼容约定记录在对应的开发指南分册。
5. 检查 diff，仅提交本次相关改动。每次完成后创建 Git commit，记录验证结果及实际限制。
