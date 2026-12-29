# 内置插件与扩展点

[返回架构与功能开发指南](architecture.md) · [插件 SDK 与权限规范](plugin-development.md)

## 插件体系

插件基类和运行管理器位于 `src/plugins/plugins.ts`。每个插件类需要静态 `manifest` 并继承 `Plugin`：

```ts
export class ExamplePlugin extends Plugin {
  static readonly manifest = {
    id: 'example',
    name: 'Example',
    description: 'Example plugin',
    defaultEnabled: true,
  }

  async onload(): Promise<void> {
    this.registerView('example-view', (leaf) => new ExampleView(leaf))
    this.addCommand({
      id: 'open',
      name: 'Open example',
      callback: () => {
        this.app.workspace.openView('example-view', 'Example')
      },
    })
  }
}
```

插件可以注册 View、Ribbon、命令、设置页、文件扩展名、CodeMirror 扩展、编辑器右键菜单和跨插件 API。`addCommand()` 会自动把命令 id 变成 `<plugin-id>:<command-id>`；`registerEditorExtension()` 和 `registerEditorContextMenuCommand()` 通过 Markdown Editor 插件公开的 API 安装扩展。注册方法会把清理函数挂到 `Component`，禁用插件或切换 Vault 时统一撤销。

Markdown 编辑器右键菜单也使用插件注册点。`section` 可以是 `insert`、`format`、`clipboard` 或 `root`；命令 id 会自动加上插件 id 前缀，并在插件卸载时注销。回调上下文提供当前 `EditorView`、Leaf、文件路径、右键位置和选区快照：

```ts
this.registerEditorContextMenuCommand({
  id: 'insert-callout',
  name: '插入 Callout',
  section: 'insert',
  order: 80,
  check: ({ view }) => !view.state.readOnly,
  run: ({ view }) => {
    view.dispatch(view.state.replaceSelection('> [!note]\n> '))
    view.focus()
  },
})
```

插件分为两组：

- 核心插件：在符合启动条件的笔记库中自动加载，由应用管理启停。
- 可选插件：由 `.cnote/community-plugins.json` 保存启停状态，默认行为由 `manifest.defaultEnabled` 决定。

每个插件在自己的目录提供 `plugin.ts`，默认导出注册函数。例如 `src/plugins/example/plugin.ts`：

```ts
import type { App } from '../../App.ts'
import { ExamplePlugin } from './example.ts'

export default function register(app: App): void {
  app.registerPlugin(ExamplePlugin, { order: 100 })
}
```

`src/plugins/discoverPlugins.ts` 使用 Vite 的 `import.meta.glob('./**/plugin.ts', { eager: true })` 自动发现这些入口。新增打包内插件只需新增目录和入口，不再修改 `App.ts` 或中央插件列表；发布新插件仍需重新构建应用，这不是任意远端脚本的动态安装机制。

`app.registerPlugin()` 在 `App.start()` 之前登记插件定义，不直接执行 `onload()`。选项包括 `core`（默认 false）、`order`（默认 0，组内升序，同序按 id）和 `conditions`（可选 `['local']` / `['opfs']`，省略时适用两者）。核心插件先加载，可选插件随后加载；依赖编辑器 API 的插件须排在 Markdown Editor 之后。重复 id 或启动后注册会报错。注册表属于各自的 App，切库时新建，不使用全局 App 单例。运行期的启停与清理由 `PluginManager` 继续负责；直接创建 App 的调用方也应在启动前调用入口或自行注册。

标签、链接、属性和列表解析由核心 MetadataCache 提供；关闭可选的标签插件仅关闭面板和高亮，编辑保存仍保留标签数据。插件通过数据 capabilities 声明需求，无需依赖标签界面插件。

支持从 Vault 的 `.cnote/plugins/<id>/` 加载 `manifest.json`、单文件 ESM `main.js` 和可选 `styles.css`。设置 → 插件中扫描、确认权限并启用；新包默认关闭，代码更新或更换设备需要重新信任。当前是可信 host JavaScript，权限检查不构成安全沙箱。支持必需/可选依赖、版本检查、循环检测及卸载清理；内置 core 也声明统一契约。

[标签概览示例](../examples/plugins/tag-summary/manifest.json) 展示了可在笔记库中启用的动态插件。

当前各插件入口声明的实际注册如下：

| 类型 | 插件 | 主要能力 |
| --- | --- | --- |
| 核心 | Markdown Editor | `.md` 编辑/预览、CM6 扩展注册表和编辑器右键菜单注册表 |
| 核心 | Recall | Markdown 预览上的概念卡/挖空回忆状态和 `recall:toggle-mode` 命令 |
| 核心 | Bases | `.base` FileView、Base 代码块和新建命令 |
| 核心 | Canvas | `.canvas` FileView 和新建命令 |
| 核心 | Backlinks | 跟随最近活动 Markdown 文件的右侧双链 View |
| 核心 | File Explorer | `Vault.root` 文件树、文件菜单和 `file-explorer` 定位 API |
| 核心 | Image/PDF Viewer | 常用图片格式与 PDF 的只读 FileView |
| 核心 | Search | 全库搜索 |
| 可选 | Tags | 标签汇总和标签交互 |
| 核心 | Excalidraw | `.excalidraw`、`.excalidraw.md` 编辑/预览和新建命令 |
| 核心 | Templates / Daily Notes | 模板插入与按日期打开或创建日记 |
| OPFS 核心 | Sync | 仅 OPFS 启动时加载，支持 GitHub/WebDAV 单向拉取或 WebDAV 直连写回 |
| 可选 | Recent Files | 最近打开文件列表 |
| 可选 | 编辑工具栏 | 在 Markdown 编辑视图提供格式切换、六色高亮与彩色加粗、块与列表、插入及撤销重做操作 |
| 可选 | Folder Notes | 从文件夹打开同名笔记，或在文件夹菜单中创建项目说明 |
| 可选 | Calendar | 从 metadata 和外部接口汇总的日/周/月日历；日页面含提醒、外部日程与前后日切换 |
| 可选 | Tasks | 汇总 MetadataCache 的 Markdown 任务；按状态、关键词、路径、标签和 List 内联属性过滤，支持截止/完成日期正序与倒序、每页 50 项分页和持久化过滤方案 |
| 可选 | Projects | 读取项目根目录的一级子文件夹和项目说明文件，按状态、Area、Tag 过滤，汇总截止日期、修改时间和任务进度 |
| 可选 | Global Graph | MetadataCache 驱动的全局双链图 |

核心插件的数组顺序也是依赖顺序。Markdown Editor 必须先加载并发布扩展注册 API，Recall 和 Bases 才能注册其 CM6 扩展；Sync 只有当前 `startCondition === 'opfs'` 才加入核心插件列表。

### 命令与菜单扩展点

`CommandManager` 在 `document` 捕获阶段统一处理快捷键，命令可以用 `checkCallback(true)` 动态判断当前上下文是否可用。内置全局快捷键包括：

| 快捷键 | 行为 |
| --- | --- |
| `Ctrl/Cmd+P` | 打开命令面板，按名称或 id 过滤所有当前可用命令 |
| `Ctrl/Cmd+S` | 立即调用活动 `EditableFileView.save()` |
| `Ctrl/Cmd+,` | 打开设置 |
| `Alt+W` | 关闭当前 Leaf；浏览器保留的 `Ctrl/Cmd+W` 不作为网页快捷键 |

Workspace 公开三类菜单事件：`file-menu` 用于文件树条目，`tab-menu-mode` 用于预览/回忆等 View 模式，`tab-menu` 用于普通标签操作。编辑器内部菜单单独走 Markdown Editor API，避免其他插件直接依赖具体 `MarkdownView` 实现。

Markdown 编辑器右键菜单的“更改格式”只替换每行的块格式标记，保留原有空格或 Tab 缩进。无序列表、有序列表、任务列表、正文、标题和引用之间切换时不会把嵌套层级移到行首；转换已有任务时会完整移除原复选框状态，再写入目标格式。

开发服务器运行时，通用 `Events.trigger()` 会把每一次 Cnote 事件通知输出到浏览器 Console，格式为 `[cnote:event] <来源类> <事件名> listeners=<数量> ...参数`；即使当前没有监听器也会记录，便于追踪事件链。生产构建会移除该行为。这里仅覆盖 Cnote 类型化事件总线，不记录浏览器原生 DOM 事件。

如果插件需要跨设备数据，使用 `loadData/saveData`；Tasks 的过滤方案就保存在 `.cnote/plugins/tasks/data.json`，跟随 Vault 同步。每个方案完整保存完成状态、关键词、路径、标签、多个 `key/value` 属性条件和排序方式，Ribbon 或 `tasks:open` 命令打开的 TaskView 可以直接切换。属性条件的 key/value 和标签直接使用 MetadataCache 的运行时汇总提供浏览器自动补全，文件或路径条件则直接使用 `Vault.fileMap` 中的文件与文件夹条目；路径和标签候选都逐层展示，初始只列顶层，输入父级和 `/` 后才列下一层。多标签补全只替换当前输入项并保留前面的标签。缓存或文件树变化后同步刷新建议，不建立 Tasks 私有索引。如果数据包含 Token、密码、目录句柄或只对本设备有效，应建立按 `vault.cacheKey` 隔离的设备存储。

### 编辑工具栏

`src/plugins/editing-toolbar/plugin.ts` 以 `order: 45` 注册默认启用的可选插件 `editing-toolbar`，依赖 `markdown-editor` 的 `^1.0.0` 接口。插件启动时同步注册主编辑器扩展 `editing-toolbar:toolbar`（顺序 40），随后读取配置。切换文件、调整布局和卸载时的处理见[工作区与 Markdown 编辑器](workspace-editor.md#编辑工具栏)。

「设置 → 插件选项 → 编辑工具栏」可调整显示位置、窄窗布局和五个分组，修改立即作用于当前库所有已打开的编辑器。配置通过 `loadData/saveData` 存入 `.cnote/plugins/editing-toolbar/data.json`。默认值为 `visible: true`、`position: 'top'`、`overflowMode: 'overflow'` 和 `hiddenGroups: []`。恢复默认会重新显示全部分组。

在可编辑 Markdown 标签页中按 `Ctrl/Cmd+P` 可执行 `editing-toolbar:` 前缀的五条命令，分别为 `toggle-toolbar`、`strikethrough`、`highlight`、`inline-code` 和 `clear-formatting`。隐藏工具栏后命令仍可用，停用插件会移除命令、设置页和扩展。

### 项目插件

独立的“文件夹笔记”（`folder-notes`）插件支持点击文件树中的文件夹名称打开 `<文件夹>/<同名>.md`，包括尚未下载的远端笔记；点击左侧箭头仍展开/折叠，没有同名笔记时点击名称也按原行为展开。文件夹右键“设为项目文件夹”会创建同名 Markdown，或更新已有笔记的 YAML 为 `type: project`、`status: active`，保留其他字段和正文。无效 YAML、未保存修改或保存冲突会阻止更新并显示提示。关闭该插件即可恢复文件夹原有点击行为，Projects 插件继续独立保留。

Projects 是独立的可选插件，但不建立自己的项目或任务索引。它每次从 `Vault.getFolders()` 取得实际目录结构，从 `MetadataCache.values()` 取得项目 frontmatter、Tag 和 List 任务，再用纯查询函数生成 Project View。默认项目根目录是 `200-Projects`，可以在设置的“项目”页配置多个相对 Vault 的根目录；设置和当前过滤条件保存在 `.cnote/plugins/projects/data.json`。

每个项目根目录的一级子文件夹都会成为候选。插件依次查找文件夹范围内声明 `type: project` 的 Markdown、文件夹直属的同名 `.md` 和 `README.md`；找到说明文件才是正式项目，没有找到时仅显示为“未配置候选”。位于配置根目录之外、但显式声明 `type: project` 的 Markdown 也会作为独立项目出现。项目身份不由 Tag 决定。

项目状态在内部始终归一化为 `active`、`planning`、`on-hold`、`completed` 和 `archived`，Project View 和过滤器只依赖这五种稳定语义。默认从 frontmatter 的 `status` 属性读取相同英文值；插件设置可以修改状态属性 key，并分别设置五种内部状态对应的外部 value。例如把 key 改成 `项目状态`，把五个 value 改成 `进行中`、`计划中`、`暂停`、`已完成`、`已归档` 后，项目文件可以写 `项目状态: 进行中`。五个外部值必须非空且互不重复；缺少状态或值无法识别的正式项目按 `planning` 展示。

任务先读取 List 内联字段 `[project:: [[项目名]]]`，通过 MetadataCache 的链接解析和项目别名匹配；显式引用无法解析时留在“未归属任务”，不会再按目录猜测。没有 `project` 字段的任务才按所在项目文件夹自动归属。Project View 默认只展示 `active` 项目，可按状态、Area、Tag 和关键词过滤，按截止日期正序/倒序、任务进度、最近修改或名称排序；点击项目首页和任务统一通过 `Workspace.openFile()` 打开，点击文件夹通过 File Explorer 的 `revealPath()` 定位。

Project View 使用“总览卡片 → 单项目详情”的两级结构，当前项目和详情页签保存在该 Leaf 的可序列化 state 中。项目详情分为：

- 项目文件：项目首页、项目文件夹内的全部文件，以及在 frontmatter 中通过 `project: "[[项目]]"` 或 `projects` 数组显式归属的外部 Markdown；显式属性优先于所在文件夹，多项目数组可以让同一文件进入多个项目。
- 项目任务：继续复用 MetadataCache 中的 List 任务，未完成任务优先，再按 `due` 从早到晚显示。
- 相关提及：项目成员指向外部文件的直接正向链接，以及外部 Markdown 指向任一项目成员的直接反向链接；日期文件中的反向链接，以及日期文件里通过 `[project:: [[项目]]]` 归属的任务标记为“日记动态”。任务属性中的嵌套双链不依赖普通 outlinks 解析。项目成员之间的内部链接不会重复显示，也不会递归追踪链接的链接。

详情中的文件、任务和提及都通过 `Workspace.openFile()` 打开来源或目标文件。成员关系、任务关系和直接提及均在纯查询过程中即时生成，Projects 不持久化第二份关系索引。

项目文件按“Markdown 文档 → 折叠的代码文件夹 → 其他附件”的顺序展示；代码目录内的 Markdown 也保持独立并置于最前，不会被代码分组隐藏。某个目录直接包含 `src/` 或工程标记文件时，该目录就是代码根。支持的常见标记包括 JavaScript/TypeScript 的 `package.json`，Python 的 `requirements.txt`、`pyproject.toml`、`Pipfile`、`setup.py`，C/C++ 的 `CMakeLists.txt`、`Makefile`、`meson.build`，Java/Kotlin 的 `pom.xml` 与 Gradle 文件，以及 Go、Rust、.NET、PHP、Ruby 的常见工程文件。折叠项用独立的彩色语言徽标显示推断类型，文件夹名称保持正文颜色；混合工程可以并列显示多个语言徽标。项目中可以识别多个嵌套前端/后端工程，父代码根已经覆盖的子根不会重复展示。未处于代码根内的常见源码、脚本、样式、配置、`Dockerfile`、`Makefile` 和 `.gitignore` 等文件会归入“其他代码文件”。分组可在 Cnote 文件树中定位，也可唤起 VS Code 打开对应代码根目录。后者需要在“设置 → 项目”填写当前 Vault 的本机绝对路径；配置按 `vault.cacheKey` 隔离并只保存在当前浏览器，不写入 `.cnote`、不会同步。浏览器的 File System Access 句柄和 OPFS 都不公开真实系统路径，因此普通网页不能可靠地直接唤起系统文件管理器；若以后需要该能力，应由桌面宿主提供受控的本机打开接口。

### Base 视图

编辑模式下，`.base` 文件和 Markdown 的 `base` 代码块均提供「添加视图」和「过滤条件」按钮。「添加视图」支持命名并选择表格或列表，创建后自动切换；名称不能为空或与已有视图重复。新视图继承全局过滤条件，不复制其他视图的条件，配置保存至 YAML 的 `views` 列表。可以选择「所有视图」或「当前视图」，通过属性、比较方式和值添加条件，组合 AND / OR / NOT 条件组；笔记属性使用 `note.type` 等名称，支持属性建议及文本、数字、布尔值。点击「应用过滤」后写回 Obsidian Bases 格式的 YAML（全局 `filters` 与 `views[].filters` 同时生效），并走原有保存流程；取消不修改文件。代码块修改支持编辑器撤销。复杂表达式保留为可编辑的表达式，不会自动改写成简单条件；阅读模式不显示修改入口。此功能沿用现有查询引擎，尚不代表完整支持 Obsidian 的全部函数。

### 编辑草稿与保存冲突

Base 的 metadata 刷新只更新查询结果，保留可视化条件草稿、搜索内容和编辑焦点，独立文件与内嵌代码块均适用。文本文件发生保存冲突时，可通过「处理保存冲突」对照当前编辑和磁盘内容；「保存副本并重新加载」先写入唯一命名的冲突副本，再加载原文件。放弃编辑需勾选确认，且会再次检查磁盘版本，防止覆盖或丢弃对照后发生的新修改。

### Base 大库查询

Base 按 metadata 版本复用文件查询行；metadata 更新会使缓存失效，同一帧内的结果刷新会合并。反链与公式按需读取，搜索输入采用 120ms 防抖，表格和列表每页最多渲染 100 条。分页不改变 YAML 中的 `limit`、排序和汇总语义。

### Base 表达式兼容范围

表达式使用独立语法树解析，支持括号、逻辑运算、比较、加减乘除取余、`note["属性名"]`、数组索引，以及 `date()`、`now()`、`today()`、`list()`、`if()`。`this.file` 指向当前 `.base` 文件或承载代码块的 Markdown 文件（侧栏目前同样使用承载文件，不跟随主区活动文件）。未知文件属性、未知函数、格式错误及公式循环引用会明确报错；缺失笔记属性仍按空值处理，不能误匹配数值范围。尚未实现 Obsidian 全部函数、日期格式化与完整链接对象语义。

### Tasks 子弹日记状态

在 Markdown 编辑模式下，右键 CM6 中的任务行，进入「任务状态」子菜单；也可以在任务汇总中右键任务（或聚焦任务后按 Shift+F10）。两个入口均可选择待办 `[ ]`、进行中 `[/]`、完成 `[x]`、取消 `[-]`、延迟 `[>]`、已迁移 `[<]`。修改会写回源 Markdown，保留任务正文、属性与原有换行；完成时沿用 `[completion::日期]`，改为其他状态时移除完成日期。`[<]` 仅表示任务已迁移，不自动移动任务正文。取消和已迁移不计入未完成与逾期，可以通过状态筛选单独查看，筛选方案可持久保存。源笔记未保存、存在冲突，或任务位置/内容变化时会拒绝写回并提示。

CM6 正文的任务菜单由核心 Markdown 编辑器提供，不依赖 Tasks 汇总插件是否启用。右键任务方框或任务文字都可以打开菜单；右键方框不会切换完成状态，左键仍用于勾选。通过语法解析识别任务，代码块与普通段落不会出现任务状态菜单；修改使用编辑器事务，支持撤销并走自动保存。

任务方框区分待办、完成、进行中 `/`、取消 `-`、延迟 `>` 和已迁移 `<`，编辑与预览均显示对应状态。右键方框保持光标位置，方便连续修改。菜单跟踪目标任务行的位置，自动保存更新 frontmatter 或其他行不会误报过期；目标任务内容改变或切换文件后，旧菜单仍会拒绝修改。

## DSH Host 集成

DSH 版本在独立的 dsh-cnote 仓库中维护。其 cnote-core 插件实现 `ctx.vaultIndex`，通过 `ctx.fs` 扫描笔记库并解析 metadata 与双链，通过 `ctx.storageDomain` 按库持久化缓存。消费者监听 `vault-index/ready|changed|resolved|error|config-changed`。服务提供 `blockedPaths`、带 `FsVersion` 校验的 `readFile` / `writeFile` 和 `/api/vault-index/*` 路由。

cnote bundle 还包括 cnote-workspace（文件树、标签页、分屏与 `cnoteWorkspace` 视图注册表）、cnote-cm6（Markdown 编辑与预览）、cnote-image 和 cnote-pdf。文件树从 cnote 服务读取，编辑保存使用版本校验。
