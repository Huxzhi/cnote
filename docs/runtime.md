# 运行时、存储与索引

[返回架构与功能开发指南](architecture.md)

Cnote 是一个运行在浏览器中的 Vault 笔记应用。文件可以来自用户授权的本地文件夹，也可以位于浏览器的 OPFS。`main.ts` 先取得一个 `VaultAdapter`，再为它创建一个 `App`；`App.start()` 在内部创建唯一的 `Vault`、MetadataCache、Workspace、命令、设置和插件运行环境。

## 开发与验证

```bash
pnpm install
pnpm dev
pnpm build
pnpm test
```

开发服务器由 Vite 提供。浏览器需要支持 OPFS；若使用本地文件夹 Vault，还需要支持 File System Access API 的 `showDirectoryPicker`。

## 总体架构

```mermaid
flowchart TD
  Main[main.ts<br/>应用入口与 App 切换] --> Gate[vaultGate.ts<br/>Vault 选择页]
  Gate --> Adapter[VaultAdapter<br/>本地文件夹 / OPFS<br/>files + watchers]
  Main --> App[App<br/>单 Adapter / 单 Vault 运行实例]
  Adapter --> App
  App --> Vault

  Vault[Vault<br/>adapter + fileMap + root]
  App --> Metadata[MetadataCache<br/>公开 path→metadata API]
  App --> Workspace[Workspace<br/>布局、Leaf 与 View 生命周期]
  App --> Plugins[PluginManager<br/>核心与可选插件]
  App --> Services[FileManager / Commands / Settings / Drag]

  Vault --> Metadata
  Plugins --> Workspace
  Plugins --> Vault
  Plugins --> Metadata

  Metadata <--> Cnote[(Vault/App.config.metadataCachePath<br/>HEAD + checkpoint + delta)]
  Plugins --> Remote[GitHub / WebDAV<br/>远程文件源]
  Remote --> Adapter
  Plugins --> IDB[(cnote-sync IndexedDB<br/>凭据 + 下载确认 revision)]
  Adapter --> OpfsIDB[(cnote-opfs-state IndexedDB<br/>恢复意图 + 待发布本地变更)]
  Vault --> Cnote
  Plugins --> Cnote
```

核心原则是：

- `main.ts` 管理“打开哪个 Vault”以及 App 实例的替换，不承载业务功能。
- 一个 `App` 实例只对应一个 adapter 和一个 Vault。切换 Vault 时必须关闭并丢弃旧 App，再创建新 App。
- 所有文件操作统一走 `Vault` 抽象，功能代码不应直接操作本地目录句柄或 OPFS 句柄。
- `Vault` 是 App 持有的文件整体，组合底层 adapter，并负责规范化 `fileMap`、`root` 与查询接口。
- `MetadataCache` 对外只暴露 path→metadata；内容 hash、去重、文件身份校验和增量 change journal 都是内部实现。
- 反链、已解析链接、标签汇总和 List 内联属性倒排表等派生数据只在当前 App 内存中计算；`App.config.metadataCachePath` 指向基础缓存的持久化与同步位置，默认是 `.cnote/metadataCache`。
- IndexedDB 只保存同步凭据、`base/local/remote` 下载确认 revision、OPFS 操作意图、待发布本地变更和 Vault 历史等设备侧数据，不保存 MetadataCache 的 path 或 metadata。
- Workspace 只管理布局、Leaf 和 View 生命周期；Leaf 内部如何重绘由注册该 View 的插件决定。
- 插件通过公开注册接口扩展 View、文件类型、命令、Ribbon、设置页、CM6 扩展和菜单，并将清理函数交给插件生命周期管理。

## 启动、切换与关闭时序

### 浏览器启动

入口位于 `src/main.ts`：

1. 从浏览器 IndexedDB 读取上一次打开的 Vault 类型。
2. 本地文件夹 Vault 尝试静默恢复已授权的目录句柄；OPFS Vault 尝试打开上次记录的命名根目录。
3. 无历史记录、权限需要重新授权或 Vault 已不存在时，显示 Vault Gate。
4. Vault Gate 将“本地文件”和“OPFS”并列展示，并分别列出历史 Vault。
5. 用户选择 Vault 后，Vault Gate 把 `local` 或 `opfs` 启动条件连同 Vault 交给 `main.ts`，再通过串行的 App 切换队列创建新 `App`，避免快速切换时出现两个并行 App。`main.ts` 调用 `registerBundledPlugins(app)`，让发现的插件入口注册到该 App，然后调用 `app.start()`。

OPFS Vault 的物理位置是：

```text
navigator.storage.getDirectory()
└── cnote-vaults
    ├── <vault-name-a>
    └── <vault-name-b>
```

新建 OPFS Vault 前必须输入合法且不重复的名称。名称同时参与生成设备侧 `cacheKey`，用于隔离不同 Vault 的 IndexedDB 数据。

OPFS 新建流程使用 `src/demo-notes/` 下的 Markdown、Base 和 Canvas 文件。Vite 在构建时将正文作为字符串打入应用，目录结构决定库内路径。创建命名库后，`populateDemoVault` 通过 Vault 写入示例，首次索引完成后打开 `Home.md`。创建页内重试同名库时继续写入缺失文件；从历史列表或刷新恢复已有库时直接打开，保留对示例的编辑和删除。

### `App.start()`

`src/App.ts` 是单 Vault 的组合根，启动顺序有意保持严格：

`new App(container, adapter)` 只记录挂载容器和 `VaultAdapter`，并创建当前 App 独占的 `DragManager`；此时还没有 Vault、Workspace、MetadataCache 或插件。所有其余运行服务统一由 `start()` 创建。同一 App 只接受一次有效启动。启动期间调用 `close()` 会等待启动结束，再保存并清理已创建的服务。切换 Vault 时应创建新 App。

正式启动必须由 `main.ts` 调用 `app.start({ condition })`。`condition` 只有 `local` 和 `opfs` 两种：前者使用用户授权的本地文件夹；后者使用 `cnote-vaults/<vault-name>` 下名称不重复的浏览器根目录。WebDAV/GitHub 不是 App 启动类型，而是 OPFS App 启动后加载的内置 SyncPlugin 配置。

1. 用 main 传入的 adapter 创建 `Vault`；此时不创建 MetadataCache、Workspace 或插件。
2. 创建 `VaultConfigStore`，确保 `.cnote` 和 `.cnote/plugins` 存在，并完整读取配置快照；在 UI 出现前加载 Vault 设置、主题和背景图片。
3. 把排除规则和后台扫描偏好交给 Vault，随后由 `Vault.initialize()` 扫描用户文件，建立唯一的 `fileMap`、`root` 和父子引用，同时把扫描条目暴露到 `adapter.files`。
4. 调用 `MetadataCache.create(vault, { archivePath: app.config.metadataCachePath })` 创建本 App 独占的缓存、变更日志和归档基线；工厂方法内部自动从配置位置导入 checkpoint 与 delta，调用方不负责启动导入。
5. 创建并绑定 Workspace、FileManager、CommandManager 和 SettingsRegistry，注册 App 级命令和 Ribbon。App 开始观察文件变化，并发起首次 metadata 索引。索引使用 Vault 已建立的文件树，即使设备关闭了后台扫描，也会执行这一次初始化。
6. 扫描外部插件，先加载核心插件，再按配置加载可选插件。首次索引与插件加载可以同时进行，需要完整索引的插件可等待 `whenReady()`。
7. 插件加载完成后挂载 Workspace，并通知视图布局已就绪。
8. 注册浏览器生命周期处理并启动周期维护计时器。挂载工作区时跳过额外的全库索引。支持文件观察的 adapter 每 30 分钟校验一次，其他环境每 5 分钟轮询。关闭后台扫描时只刷新当前活动文件。

`.cnote` 中同步下载的新配置不会替换正在运行的内存快照，而是在下次 App 启动时生效。

### 切换 Vault

插件或设置页通过 `App.requestVaultSwitch()` 发出请求。`main.ts` 负责：

1. 完整关闭当前 App。
2. 清除当前调试暴露和旧 App 引用。
3. 重新显示同时包含本地文件与 OPFS 的 Vault Gate。
4. 选择后创建一个全新的 App。

不要在现有 App 实例上替换 `app.vault`。Workspace、MetadataCache、插件数据和监听器都由这个 App 持有，必须随 App 一起销毁和重建。

### 关闭 App

`App.close()` 是 App 唯一的终止入口。调用方必须 `await` 它保存所有 `EditableFileView`、立即刷新 Workspace/`.cnote` 配置，并将 MetadataCache 变更导出到配置的缓存位置；落盘完成后，它再卸载插件、文件观察器、Workspace、命令、设置、MetadataCache、Vault 和 DragManager。重复调用会复用同一个关闭 Promise。App 不提供同步 `dispose()`，避免调用方在缓存尚未写完时就切换 Vault；子模块仍通过各自的同步 `dispose()`、`unload()` 或注销函数清理监听、定时器和 DOM 挂载点。

## 组件分工

| 组件 | 主要文件 | 职责 | 不应承担的职责 |
| --- | --- | --- | --- |
| 启动入口 | `src/main.ts` | 恢复上次 Vault、展示 Gate、串行关闭旧 App 并创建新 App | 文件业务、metadata 和插件逻辑 |
| Vault Gate | `src/vaultGate.ts` | 展示本地/OPFS 入口、历史记录、授权与命名创建 | 初始化 App 内部服务 |
| App | `src/App.ts` | 接受一个 adapter，按顺序组合并管理单 Vault 的 MetadataCache、Workspace、命令、设置、插件、浏览器生命周期和后台文件维护 | 具体视图渲染、远程协议实现或跨 App 全局状态 |
| Adapter 抽象 | `src/vault/adapters/VaultAdapter.ts` | 文件 I/O、扫描、能力声明、文件变化事件、`files` 扫描快照与 `watchers` 打开路径 | 解析 Markdown、持有 Workspace 或 MetadataCache 归档 |
| 本地适配器 | `src/vault/adapters/local.ts` | File System Access I/O、目录句柄历史、权限恢复、文件观察 | OPFS 命名空间和远程同步 |
| OPFS 适配器 | `src/vault/adapters/opfs.ts` | 命名 Vault、OPFS I/O、操作意图、远程清单、按需下载和待发布本地变更 | WebDAV/GitHub 协议、凭据与下载确认状态 |
| OPFS 远程源接口 | `src/vault/adapters/opfs/RemoteFileSource.ts` | 定义 OPFS 所需的远程 list/read/revision 能力 | 配置界面、协议认证或上层文件树渲染 |
| Vault | `src/vault/vault.ts` | 组合 adapter，拥有 `fileMap`、`root`、规范化父子引用和文件树更新 | 持久化 Markdown metadata |
| 文件树扫描 | `src/vault/scanFileTree.ts` | 通过 adapter 扫描目录并生成文件树批次 | metadata 解析或缓存持久化 |
| Vault 配置 | `src/vault/config.ts` | `.cnote` 配置快照、文件排除规则的解析和路径过滤 | Markdown metadata 或远程协议 |
| MetadataCache | `src/metadata/` | 对外提供 path→metadata，内部属性维护内容身份、标签出现位置与上下文、运行时双链、archive base 与 changeLog；冷重建和同步批量对账可把纯解析交给单个 Worker | 物理文件树真相或设备凭据 |
| MetadataCache 归档函数 | `src/metadata/cache/` | 以纯函数计算 checkpoint/delta、校验 hash 链；I/O 函数只通过 Vault 读写配置路径 | 持有 App 状态、IndexedDB 持久化或文件树扫描 |
| Workspace | `src/workspace/` | 左/中/右区域、Split/Tabs/Leaf 布局、View 生命周期、文件打开去重、导航、局部重绘和布局持久化 | 直接读写浏览器文件系统或渲染插件内部内容 |
| View 组件 | `src/components/` | View、FileView、EditableFileView、TextFileView、Modal、Menu、Notice 和命令面板等 UI 基础设施 | 全局 App 管理 |
| FileManager | `src/fileManager.ts` | 通过 Vault 创建、移动、重命名和删除条目，并在重命名/删除后迁移或关闭关联 Leaf | 选择文件 View、直接渲染 Leaf 或绕过 Vault 写文件 |
| PluginManager | `src/plugins/plugins.ts` | 插件加载、启停、注册清理和插件状态持久化 | 直接决定 Workspace DOM 结构 |
| Commands | `src/commands.ts`、`src/components/CommandPalette.ts` | 全局命令注册、可用性判断、快捷键分发和 `Ctrl/Cmd+P` 命令面板 | 保存插件私有配置 |
| Settings | `src/settings/` | 设置分类、控件、设备设置与 Vault 设置 | 存储同步密钥到 `.cnote` |
| Drag | `src/drag/` | 当前 App 内的拖拽 Session 和 Vault entry payload | 跨 Vault 共享运行状态 |
| Sync 插件 | `src/plugins/core/sync/` | 实现 GitHub/WebDAV 远程源、设备侧配置、三方 revision、单向拉取和 WebDAV 条件写回 | 上层文件树渲染、Markdown 解析或通用文件 I/O |
| Markdown 编辑器 | `src/plugins/core/editor/` | Markdown FileView、CM6 编辑/预览、frontmatter、表格、嵌入、右键菜单和关联页面 | Vault 扫描、插件启停或同步协议 |
| Recall 插件 | `src/plugins/core/recall/` | 在 Markdown 预览状态上增加概念卡和挖空遮罩 | 定义通用 FileView mode 或持久化独立卡片数据库 |
| Bases 插件 | `src/plugins/core/bases/` | 独立处理 `.base` YAML、MetadataCache 查询、内嵌 Base 与可编辑文件视图 | Canvas 文档、文件树或额外数据库 |
| Canvas 插件 | `src/plugins/core/canvas/` | 独立处理 `.canvas` JSON、节点/连线编辑和画布视口状态 | Base 查询、Markdown metadata 或文件同步 |
| Excalidraw 插件 | `src/plugins/excalidraw/` | 注册 `.excalidraw`/`.excalidraw.md`、编辑场景并提供图片式嵌入预览 | 通用 Canvas 或 Markdown metadata |
| Projects 插件 | `src/plugins/projects/` | 从配置根目录、项目说明文件和 MetadataCache 任务生成项目汇总、过滤与进度 | 建立私有索引，或用 Tag/文件夹猜测项目状态 |

## Vault 与 MetadataCache 体系

### `Vault`

底层 adapter 是本地文件夹和 OPFS 必须遵守的存储接口，提供：

- `list/read/readBinary/write/writeBinary/stat/mkdir/rename/remove`；
- 可选的批量 `scanAll()`；
- 可选的 `startWatching()`；
- `create/modify/delete/rename/rescan` 文件变化事件；
- `files: Map<path, ScannedVaultEntry>`，保存最近一次扫描得到的文件与文件夹条目；
- `watchers: Map<path, referenceCount>`，记录当前被一个或多个 FileView 打开的路径。

适配器完成写操作后必须发布准确的变化事件。`Vault` 组合 adapter，对 App 提供统一 I/O，并维护 `fileMap` 与 `root`；MetadataCache、FileManager 和 FileView 分别订阅 Vault 事件更新语义缓存、Leaf 路径和当前文件内容，Vault 本身不直接操作这些上层对象。本地文件夹和 OPFS 都必须提供完整的逻辑 Vault：本地 adapter 的条目来自物理扫描，OPFS adapter 的条目来自“本地实体 + 持久化远程清单 + 本地离线覆盖”。上层不为两种来源实现两套文件操作。

### `Vault` 文件树

`Vault.fileMap` 是“本次扫描确认 Vault 中存在哪些路径”的结构化真相。根目录以空路径 `''` 存在，`vault.root === vault.fileMap.get('')`。每个文件和文件夹只创建一个规范对象；文件夹的 `children` 和节点的 `parent` 直接引用 `fileMap` 中的同一对象，不能复制条目。顶层节点同样直接保存在 `root.children`。

文件浏览器从 `Vault.root.children` 开始渲染，默认只生成顶层条目；用户展开文件夹后才沿该节点的 `children` 递归生成下一层。已展开的文件夹路径属于 FileTree View state，随 Workspace 布局保存和恢复，不另建文件树缓存，也不通过 MetadataCache 获取路径。

Vault 直接维护运行时文件树和 adapter 的扫描快照；它不解析或持久化 metadata。完整扫描和增量事件必须使用相同的排除规则；`.cnote` 始终排除在用户文件树之外。OPFS 可以把普通远程文件作为 `availability: 'remote'` 的逻辑条目放进相同的 `fileMap`，读取时才物化正文；`.cnote` 则始终完整保存在 OPFS。

本地变化检测分成两层：adapter 能使用 `FileSystemObserver` 时把浏览器提供的 appeared/modified/disappeared/moved 记录转换为 Vault 事件；不支持观察时由 App 周期扫描兜底。即使观察已经启用，App 也会定期完整校验，防止浏览器漏报。完整扫描只在比较后确认目录结构或文件 stat 真正变化时发送 `structure-change`/`entry-change`，不能把“扫描完成”等同于“文件树改变”。

`watchers` 不是第二份文件索引，也不保存文件内容。每个 `FileView` 打开文件时调用 `vault.watchFile(path)` 增加引用计数，切换文件或销毁时撤销；它只表示哪些路径当前被 View 使用，可供 adapter 优化观察范围和后续冲突检测策略。当前文件存在外部 `modify` 时，只读 FileView 默认重读；可编辑 FileView 不自动覆盖内存中的未保存内容。

### `MetadataCache`

`MetadataCache` 只处理已进入 `Vault.fileMap` 的文件。外部通过 `get(path)`、`has(path)`、`entries()` 和 `values()` 使用 path→metadata API，得到 frontmatter、aliases、wiki links、tags 和 list/task 等解析结果，返回值不包含 hash。内部用 path→hash 判断文件内容身份，并用 hash→metadata 共享相同内容的解析结果；当 path 对应的 hash 改变时，MetadataCache 会自动解析或复用 metadata，并同步更新 path API。

业务层只有 `MetadataCache` 一个入口，不为 path 和 metadata 分别创建 Store 服务。两者只是类内部的 typed collection：保存时先安装新 hash 对应的 metadata，再切换 path 引用，最后统一清理已无任何 path 引用的旧 hash。

反链、已解析/未解析链接、按文件名/别名查找、标签汇总以及 List 内联属性倒排表不写入归档，而是在每次启动时由基础缓存重新计算。属性倒排表使用 `key → value → Set<contentHash>`：CM6 可直接查询已有 key/value，Base 等批量视图可再把内容哈希解析为当前路径；相同内容只建立一份语义索引，但仍可返回它对应的全部文件路径。文件树需求查询 `Vault`；语义搜索、标签、反链和属性值需求查询 `MetadataCache`。不要为了取得文件列表触发 Markdown 内容解析。

Markdown 编辑器保存时会先规范化受管理的 frontmatter，并把 CM6 已解析出的 frontmatter、outlinks、tags 和 lists 与文本一起交给 `MetadataCache.writeEditorFile()`。MetadataCache 先准备内容 hash 对应的 metadata，再通过正常的 Vault `modify` 事件提交 path→metadata 和派生链接更新，从而避免对刚刚编辑的文档重复解析。编辑器修改后默认 1.5 秒延迟保存；全局 `Ctrl/Cmd+S` 会依次保存当前活动的 `EditableFileView` 并立即刷新待保存的 Workspace 布局。布局快照没有真实变化时不会更新时间戳或重复写入。

文本文件打开时，Vault 对编辑器实际读取到的内容计算一次 SHA-256；该 hash 同时作为编辑会话的保存基线，并交给 MetadataCache 校验。正文会在读取和 hash 完成后立即进入 View，MetadataCache 校验则从下一任务开始在后台执行，不阻塞首屏。启动后的首次 metadata 维护直接复用 `Vault.initialize()` 已建立的 `fileMap`，不会立刻重复扫描存储；全量 metadata 扫描每处理一个文件都会让出前台通道，已打开文件的精确快照优先提交。没有有效归档的冷重建以及同步后的批量对账会懒加载单个 Metadata Worker，把 frontmatter、链接、标签和列表等纯 Markdown 解析移出 UI 线程；普通打开、保存和少量增量变化仍在主线程按高优先级处理。Worker 不修改 Map 或 changeLog，结果返回后主线程会再次核对文件身份，再统一提交缓存和事件；浏览器不支持 Worker 或 Worker 加载失败时自动回退到相同的主线程纯解析器。缓存一致时不重复解析，不一致时以实际读取内容修正 path→metadata。Markdown 底部的双链、标签和上下文 CM6 也不参与首屏：短文档在下一帧渲染，长文档等滚动接近底部后再渲染。保存前 Vault 会在按 `vault + path` 串行的写锁中重新读取当前文件并比较基线：同一浏览器的多个 App 使用 Web Locks，不支持时使用进程内队列。外部内容已经变化时不会覆盖磁盘文件，编辑页继续保留本地内容，并在面包屑和状态栏显示“保存冲突”；没有本地修改的页面会自动载入外部版本。

MetadataCache 的运行期变化会防抖自动导出到配置路径，并持续覆盖本次 App UUID 对应的 Delta；没有新 revision 时归档算法不会重写文件。页面进入后台时立即启动 Workspace 和 MetadataCache 的并行落盘，`pagehide` 再做相同的尽力刷新，但不会在文件 View 仍可能加载时主动调用其 `save()`。切换 Vault 和主动关闭 App 才会先等待所有可编辑 View 保存完毕，再等待 Workspace 与 MetadataCache 完成，因此这些受控关闭路径能够保证最终导出。

### MetadataCache 的增量导入和导出

`MetadataCache` 内部拥有 `path` 和 `metadata` 两个 collection。每个 App 都创建全新的 MetadataCache，因此不同 Vault 自然隔离，不使用全局 Map，也不把缓存复制到 IndexedDB。hash 和 collection 不属于公开 API。

MetadataCache 创建时为本次 App 运行期生成一个随机 UUID，并把启动后的 Map 修改记录到类属性 `changeLog`。日志按 `collection + key` 合并，并使用单调 revision 防止旧导出确认误删后续修改。归档基线保存在类属性 `archiveBase`：

```ts
{
  headHash,
  tipHash,
  checkpointHash,
  generation,
}
```

`MetadataCache.save()` 先整理内部 collection，再通过 Vault 从 `App.config.metadataCachePath` 读取当前 HEAD。无状态纯函数根据 snapshot、archive base 与 changeLog 生成 delta；普通增量导出不读取完整 checkpoint。一个 App 运行期的所有导出都使用同一个 UUID 文件名，并覆盖该 Delta；因此 changeLog 在普通 Delta 导出后继续保留该运行期的累计变化。没有新 revision 时重复保存不会重写。生成 checkpoint 后，已包含的日志才会清除，同时立即生成新的 UUID，后续变化写入新的 Delta。关闭并重新创建 App 也会自然获得新的 UUID。

基线不一致时，才通过 Vault 读取 checkpoint/delta、由纯函数恢复临时记录，并重放当前 App 的累计变化。Ribbon 和设置页通过 `exportCache()` 调用同一流程并显示结果。

归档使用 HEAD、checkpoint 和 delta 文档。Checkpoint 仍以内容 hash 命名；HEAD 对每个 Delta 保存 `{ id, hash }`，其中 UUID `id` 决定可覆盖文件名，`hash` 用于内容校验。HEAD 同时记录两个 collection 的 root hash 和记录数：

```text
<App.config.metadataCachePath>/
├── HEAD.json
├── checkpoints/<hash>.json
└── deltas/<runtime-uuid>.json
```

`MetadataCache.create(vault, options)` 在创建服务时自动完成启动恢复，`App.start()` 不调用导入方法。缓存路径来自 `.cnote/settings.json` 中的 `metadataCachePath`，由文件设置页修改并保存在 `App.config`，默认 `.cnote/metadataCache`，且必须位于 `.cnote` 内。公开的 `reload()` 只用于同步插件下载了新归档后的运行期重新加载。缓存可以根据 Vault 文件重建，不提供旧格式迁移；格式不合法时通过 Vault 清理配置位置，再从本地文件重新生成。

MetadataCache 归档属于 Vault 的可同步数据。OPFS 写 checkpoint、delta 等依赖文件时不把它们分别登记成普通用户文件修改；成功更新 `HEAD.json` 后，以 `{ root, headHash, generation, localRevision }` 登记一条归档级待同步变化。同步端必须先发布依赖文档、最后发布 HEAD，并在确认精确的 `localRevision` 后清除记录。这样自动导出的缓存会被同步，同时不会把一条逻辑归档拆成若干相互冲突的普通文件。

稀疏 OPFS 的后台 MetadataCache 重建会跳过尚未物化的 `remote` 文件，避免为了验证缓存下载全部正文。它使用已经同步到 `.cnote/metadataCache` 的 path→hash 与 hash→metadata；文件真正打开并下载后，正常的 Vault 事件才触发内容校验和必要的重新解析。

### 索引状态与事件

链接解析使用去重来源队列：每批最多处理 64 个来源文件，每个文件每解析 256 条引用让出一次主线程；同一来源因多个名称命中也只排队一次。等待更新完成的接口会等待该队列，全部处理完成后才发布 `resolved`。`metadataCache.getIndexingStatus()`（插件为 `ctx.metadata.getIndexingStatus()`，需 metadata.read）返回只读快照：`initialized`、`phase`（idle/scanning/resolving/updating/disposed）、`remainingScanFiles`（本次扫描尚未处理的文件数）、`pendingUpdates`（包含正在执行的更新任务及排队的前台任务数）、`pendingLinkSources`（未完成出链更新的来源数）。这些是待办数量，不是固定总量的百分比；idle 也不等于首次初始化完成，初始化请检查 initialized。

`metadataCache.initialized` 是公开只读状态：首次完整扫描及派生索引完成前为 `false`，完成后为 `true`，关闭时恢复 `false`；后续正常增量更新不重置。依赖数据的视图在初始化期间显示“正在初始化索引…”，收到首次 `resolved` 后读取完整数据。动态插件通过 `ctx.metadata.initialized` 查询，SDK 在初始化前不转发数据更新事件，直接读取会抛出明确错误。插件应先订阅 `onResolved`，若当前已 initialized 再立即刷新；无需阻塞插件加载。

Metadata 事件分为 `changed(path)`（单文件解析完成）、`resolve(path)`（该来源出链完成解析）、`resolved()`（本轮更新队列完成）。`deleted(path)` 在删除路径数据后通知，相关出链随后更新。增量和批量更新都发布完成事件，未变化的复查不重复广播。双链、标签、Base 和全局图谱聚合视图在 `resolved` 时刷新。`whenReady()` 只等待首次完整扫描，不发起扫描，也不等待后续增量更新；App 在插件加载前统一启动首次扫描，即使关闭周期性后台扫描也会执行一次初始化；`whenSettled()` 等待 Vault 与 metadata 当前更新队列稳定，包含等待期间加入的任务。不要在索引更新内部等待其自身队列。此事件约定参考 Obsidian，但参数保留 Cnote 的路径字符串，重命名仍兼容原有删除/更新通知。

Metadata 双链索引区分批量扫描与日常更新：批量扫描完成后统一解析待更新出链；单文件更新只重算自身，以及受文件名、路径或别名变化影响的引用来源。`metadataCache.getOutgoingLinks(path)` 返回 `resolved` / `unresolved` 两组出链（未解析包含缺失和歧义）。目标名称反向索引同时覆盖两组，新增同名文件、删除或别名变动都能正确更新反链及重复引用计数。标签、属性等聚合索引目前仍采用全量重建。

索引任务持续超过约 600ms 时，Notice 会显示扫描、更新与链接解析的待办数量，每 250ms 检查并按需更新同一个通知。短任务不弹窗；完成后自动收起，手动关闭后本轮不再弹出，关闭应用或切库会清理通知和计时器。

### 重命名与双链更新

“设置 → 文件 → 重命名时自动更新双链”默认开启，配置保存在当前 Vault 的 `.cnote/settings.json`，修改立即生效。关闭后重命名/移动会等待索引并检查入链；有引用时询问“更新链接并重命名”“仅重命名”或“取消”，无引用时直接执行。单次选择不改变默认设置；重新开启仅影响后续操作，不追溯修复之前的链接。

通过应用重命名或移动文件/文件夹时，FileManager 使用 metadataCache 的反向链接索引更新引用它们的 Markdown 双链，保留显示别名、标题/块定位和显式 `.md` 扩展名，目标按当前 Vault 的双链路径设置生成。先保存已打开的草稿并等待索引就绪，再读取引用文件；写入带版本校验，冲突时保留新内容并报告未更新的文件。仅处理已建立索引的双链，不会为了发现未知引用下载全部远端正文；外部文件系统重命名不触发此改写。

设置 → 文件 → 更新双链的路径格式提供三种选择：短链（默认）、相对路径、从库根目录开始的路径。重命名或移动文件/文件夹时，短链模式基于操作后的文件树检查重名：名称唯一则使用 `[[笔记]]`，有重名则回退为完整库根路径 `[[目录/笔记]]`；不使用部分目录消歧。相对路径以引用笔记操作后的目录为起点，使用 `[[./笔记]]` 或 `[[../目录/笔记]]`；库根路径使用 `[[目录/笔记]]`。保留原有别名、标题/块锚点及显式 `.md` 扩展名；移动来源笔记时也会修正其已有相对出链。相对链接的打开、反链索引、嵌入及引用预览均按来源笔记解析。设置按 Vault 保存并立即生效，仅作用于本次需要更新的已索引双链，不批量改写无关笔记；仍遵守“重命名时自动更新双链”的开关与确认流程。

## 配置和数据存放位置

不同数据必须按照生命周期和安全属性选择存放位置：

| 数据 | 存放位置 | 是否随 Vault 迁移 | 说明 |
| --- | --- | --- | --- |
| Workspace 布局 | `.cnote/workspace.json` | 是 | 由 `VaultConfigStore` 预加载并延迟刷新 |
| 外观与主题扩展 | `.cnote/appearance.json` | 是 | UI 挂载前读取；保存基础主题、自定义变量、当前背景路径和透明度 |
| 背景图片 | `.cnote/backgrounds/*` | 是 | 设置页选取后通过 Vault 复制；保留多张图片供后续切换 |
| 可选插件启停 | `.cnote/community-plugins.json` | 是 | 核心插件不在此列表中 |
| Vault 设置 | `.cnote/settings.json` | 是 | 包含文件排除规则和 `metadataCachePath`；运行期保存在 `App.config` |
| 插件数据 | `.cnote/plugins/<plugin-id>/data.json` | 是 | 通过 `Plugin.loadData/saveData` 访问 |
| path→metadata 运行缓存 | 当前 App 的 Map | 否 | 按 App/Vault 隔离，关闭 App 后释放；hash 不对外暴露 |
| MetadataCache 归档 | `App.config.metadataCachePath` | 是 | 默认 `.cnote/metadataCache`；启动恢复、增量导出和跨设备同步 |
| 同步配置、Token 和密码 | `cnote-sync` IndexedDB 的 `config` | 否 | 由同步插件独占，只属于当前浏览器，禁止写入 `.cnote` |
| 已确认下载状态 | `cnote-sync` IndexedDB 的 `download-revisions` | 否 | 由同步插件按路径保存 `base/local/remote revision`，用于变更判断和冲突保护 |
| 待发布本地变更 | `cnote-opfs-state` IndexedDB 的 `pending-file-changes` | 否 | OPFS 本地 set/remove 的合并日志；远程下载不会写入 |
| 待发布 MetadataCache 归档 | `cnote-opfs-state` IndexedDB 的 `pending-archive-changes` | 否 | 按归档根目录合并，只在新 HEAD 落地后记录 head hash、generation 和本地 revision |
| 远程文件清单副本 | `cnote-opfs-state` IndexedDB 的 `remote-file-catalogs` | 否 | 让 OPFS 离线恢复完整逻辑文件树；不保存正文 contentHash，丢失后可从远程重建 |
| OPFS 恢复意图 | `cnote-opfs-state` IndexedDB 的 `operation-intents` | 否 | 保证中断的 write/rename/remove 可以在下次打开时恢复 |
| 最近本地目录句柄和上次 Vault | `cnote` IndexedDB | 否 | 用于启动恢复和 Gate 历史列表 |
| 设备显示/扫描偏好 | `localStorage` | 否 | 不应改变 Vault 在其他设备的行为 |

`VaultConfigStore` 在内存中提供同步的 `StorageLike` 快照，底层异步写回 `.cnote/*.json`。需要跟随 Vault 的新配置应接入它；凭据、权限句柄和纯设备偏好不得接入它。

### 保存与服务生命周期约束

- `EditableFileView.prepareClose()` 保存后检查脏数据和冲突；失败时拒绝关闭。关闭标签、切换工作区、替换视图与插件卸载会先进行该检查，保留无法保存的编辑器；关闭 App 失败后可处理冲突并重试。
- `PluginManager.disable()` 和 `disposeAll()` 为异步方法，调用方必须等待结果。并发启用同一插件共享一次初始化；加载期间禁用会取消激活并清理注册项。全部卸载按实际加载顺序的逆序执行；清理异常单独记录，不中断其他清理。当前插件禁用前会保守地检查所有编辑页，避免撤销扩展时破坏未保存内容。
- `VaultConfigStore.flush()` 会排空写入期间新产生的配置修改，完成才代表最新快照已落盘；写入失败保留待保存数据并报告错误。
- 普通文件内容修改仅刷新目标文件 stat，保留文件树节点；并发全量重建请求合并，扫描期间发生的新变更会再校验一轮。新增、删除、重命名等结构变更仍使用全量校验兜底。
- 公共标签解析放在 `lib/cm6`，元数据缓存通过 `export-status` 事件报告导出结果，由 App 展示通知。TypeScript 启用 `strict`。

## 同步插件现状

同步能力位于 `src/plugins/core/sync/`，只在以 `opfs` 条件启动的 App 中加载。未配置同步时，OPFS Vault 仍然完全离线可用。插件的 WebDAV 账号/密码、Bearer Token 或 GitHub Token 从当前 OPFS Vault 的设备侧配置读取。GitHub 公开仓库可以不填写 Token。连接 WebDAV 继续使用同一个 OPFS 根目录和 cacheKey。

远程协议实现 `RemoteFileSource`，并由 SyncPlugin 注入 `OpfsVault`。Vault 和 MetadataCache 不依赖 GitHub/WebDAV。OPFS 把最新远程清单持久化到设备侧 IndexedDB，重开后即使离线也能恢复完整逻辑文件树。本地没有某个已知远程普通文件时，`read/readBinary` 才按需下载该文件。

### GitHub 和 WebDAV 单向拉取

1. WebDAV 或 GitHub provider 获取远程完整文件列表。
2. 校验路径、重复项、revision 和文件大小。
3. 把普通远程文件写入持久化清单而不下载正文；`.cnote` 的依赖文件优先下载，MetadataCache `HEAD.json` 最后下载。
4. 同步插件使用 IndexedDB 的下载确认状态和 OPFS 待发布日志比较 revision。远程下载不会形成用户修改；普通文件通过 `read/readBinary` 物化后也仍是干净副本，只有 `write/rename/remove` 才形成离线修改。
5. 远端变化且本地没有修改时，只更新远程占位状态，或在文件已经物化时刷新本地副本；本地和远端都变化时保留本地并报告冲突。远端缺失不会自动删除本地文件。
6. 下载结束后让 Vault 刷新完整逻辑 `fileMap`，再调用 MetadataCache `reload()` 并以 Worker 优先模式对账。远程未物化文件仍会跳过，不触发按需下载；只有本地已有且确实失效的 Markdown 才进入 Worker，运行时双链由导入和对账后的基础缓存重建。

OPFS 的普通 write/rename/remove 会把文件级 set/remove 合并到 `pending-file-changes`，远程下载不写该日志。MetadataCache 自动导出单独写入 `pending-archive-changes`。拉取模式不会上传、删除本地独有文件或自动合并冲突。

### WebDAV 直连

- 只有显式设置 `direct: true` 才启用。设置页编辑连接信息时保留草稿，点击「连接并同步」通过 PROPFIND 验证目录后才保存到设备。直连与仅拉取的 provider ID 分开。切换连接、卸载插件时停止旧会话、请求和定时器。
- `WebDavSession` 在开库、恢复联网、手动刷新时请求完整目录。直连跳过根目录 `.cnote` 和临时文件，保留空目录。首次将已有 OPFS 正文纳入待上传记录，包括没有本地修改日志的文件。远端独有正文按需读取。对已下载且未编辑的文件，远端版本变化时刷新正文，下载落盘前再次检查本地修改。
- 用户保存先完成 OPFS 写入和日志记录，随后通知会话合并上传，普通编辑不会重新遍历远程目录。Web Locks 按库串行协调同步。网络失败退避重试。切换库或关闭页面时未完成的修改留在原库，重开后继续处理。
- `DirectWebDavSync` 使用 `download-revisions` 中确认过的远端版本。普通直连新建用 `If-None-Match: *`，改写和删除用强 ETag 的 `If-Match`。同名文件、条件失败或响应丢失时比对正文，只有内容相同才接受已有版本。冲突保留本地文件和待处理记录。成功后更新版本和清单，按 localRevision 精确确认，不能清除请求期间发生的新修改。
- OpenList 兼容模式使用 `direct: true, openList: true` 和独立的 provider ID。目录中的版本只用于判断何时更新缓存。下载在 OPFS 写锁内通过 `onMaterialized` 记录原始字节的 SHA-256 到 `base.local`，同步批次只按路径更新版本记录，避免覆盖按需下载的摘要。
- OpenList 写回不发送 HTTP 条件头。先 GET，若内容已等于待写入版本则直接确认。只有远端摘要匹配基线，或全新路径经 GET 确认为 404，才发 PUT。上传后重新 GET 校验，无法确认时保留待处理日志。删除也需先核对内容。检查与写操作之间仍存在并发窗口，不能保证原子更新。用 `node scripts/test-webdav-direct-browser.mjs <playwright-module> <chrome-executable> --openlist` 验证无 ETag 场景。
- 只向删除时绑定的直连目标传播文件删除。历史删除不上传。移动按新路径写入与旧路径删除处理，若本轮写入有冲突或失败，暂缓删除。目录用 MKCOL 创建，不递归删除远程目录。远端缺失时保留已缓存的本地正文。

### 离线文件树与应用启动

OPFS 仅远端文件也会将路径和文件名登记到 metadataCache 的链接索引，无需先下载即可解析双链并点击打开；打开时才按需下载正文。别名、标签和该文件内部的出链仍依赖同步的 metadata 归档或正文解析，不会为补全这些数据自动下载整个库。

打开仅远端的文件时，文件页面显示“正在下载中…”，读取完成后展示正文，失败则显示对应视图的错误提示。该状态由 FileView 统一管理，适用于文本、图片和 PDF；下载期间隐藏旧内容并禁止操作，切换文件或关闭页面会清理提示，本地已下载文件不显示下载提示。

本地文件夹与 OPFS 写入在 `write()` / `close()` 失败时会尝试 `abort()`，并保留原始错误。浏览器生成的 `.crswap` 临时文件（大小写不敏感）会从文件枚举、扫描、远端目录及缓存目录恢复中过滤，不进入笔记索引或同步下载；临时文件替换正式文件时仍触发重新扫描。应用不会主动删除磁盘上的临时文件，避免干扰进行中的保存。

GitHub / WebDAV 同步通过保留浏览器上下文的 `fetch` 调用读取目录与下载正文，避免出现 `Failed to execute 'fetch' on 'Window': Illegal invocation`。

GitHub 同步失败会显示 API 返回的原因，区分限流、Token 失效与权限不足；限流时展示响应头提供的等待秒数或额度重置时间。遇到 403 请查看具体原因：限流需等待后重试；Token 权限不足需授权目标仓库的 `Contents: Read-only`。普通 403 不直接判定为限流。

文件视图统一使用 `Vault`，无需判断本地文件夹或 OPFS：

- `refreshFileTree()`：刷新适配器支持的远端目录，再扫描文件树；远端失败时保留历史目录及本地文件，并向调用方报告错误。
- `getFileTreeStatus()`：查询远端文件能力、刷新失败状态和是否已有远端目录快照。
- `isFileDownloaded(path)`：查询当前树节点是否在本地可用；`read()` / `readBinary()` 优先读取本地正文，按需获取远端正文。

OPFS 文件树合并实际文件与 IndexedDB 保存的远端目录，标记“已下载 / 仅远端”，并支持“只看已下载”。没有历史目录时只扫描实际 OPFS 文件。断网不会阻止打开已下载文件，未下载文件显示“此文件尚未下载，需要联网”。文件树刷新在拉取模式只更新目录，在直连模式触发同步。GitHub 递归列表被截断时逐级读取子树。WebDAV 使用 `Depth: 1` 遍历目录，子目录失败不会发布半份目录。

生产构建会生成 `sw.js`，首次联网访问成功缓存完整应用资源后，可以断网刷新或重新打开应用。资源包括动态模块、Worker、CSS 和构建输出的字体；不缓存 Vault 正文、同步凭据或远端 API 响应。需要 HTTPS 或 localhost；开发服务器不注册 Service Worker。新版本等待旧页面全部关闭后激活，避免混用两个版本。清理浏览器站点数据会同时移除离线缓存及 OPFS 文件。

浏览器回归验证（先运行 `pnpm build`，测试环境需安装 Playwright 和 Chrome）：

```bash
node scripts/test-offline-browser.mjs <playwright/index.mjs路径> <Chrome可执行文件路径>
```

Cloudflare Pages 会把 `/index.html` 重定向到 `/`，浏览器无法用这类缓存响应完成页面导航。Service Worker 直接缓存注册作用域的根地址，与 manifest 的 `start_url` 一致。测试模拟这条 308 重定向，验证断网刷新、关闭所有页面后从启动地址重开、WebDAV 遍历失败、下载标记及筛选、OPFS 正文预览和未下载文件提示。

### 同步状态与备份

同步设置显示已下载、仅远端、未上传文件修改和冲突数量，可展开查看文件路径。拉取模式还会显示未上传 metadata 归档数量。直连模式通过左侧状态栏区分本地保存与远端确认。状态依据本地待同步记录和最近一次远端目录观察，不代表实时查询远端。

「导出 ZIP」备份 OPFS 中已下载且已保存的文件（包括 `.cnote`），不读取远端正文、不导出 IndexedDB 中的同步凭据。ZIP 内 `vault/` 是可重新打开的本地 Vault，`backup-manifest.json` 记录远端未下载文件和本地待同步状态；它不是远端内容的完整备份。为控制浏览器内存，单次最多 256 MiB、65535 个条目；有未保存内容或冲突时需先处理。导出期间请避免修改文件。

应用新版本缓存就绪后会显示常驻提示，保存后关闭所有应用标签页并重新打开即可更新；不会强制激活新 Service Worker 或覆盖编辑状态。

## 目录结构

```text
src/
├── main.ts                 # 浏览器入口与 App/Vault 切换
├── App.ts                  # 单 Adapter/单 Vault 运行实例与组合根
├── vaultGate.ts            # Vault 选择和历史记录 UI
├── vault/                  # Vault 整体、Adapter 抽象、配置与内部树扫描
├── metadata/               # MetadataCache、内存 Map、变更日志与增量归档
├── workspace/              # 布局模型、运行时、渲染和交互
├── theme.ts                # 内置主题、外观持久化与运行时应用
├── themeExtension.ts       # 可扩展变量、主题包导入导出与校验
├── components/             # View 层次、菜单、Modal、Notice 与命令面板
├── plugins/
│   ├── plugins.ts          # Plugin 基类与 PluginManager
│   ├── core/
│   │   ├── editor/         # MarkdownView、CM6 注册表、表格、嵌入和菜单
│   │   ├── recall/         # 回忆语法、遮罩扩展和菜单/命令
│   │   ├── bases/          # .base 文档、查询和 FileView
│   │   ├── canvas/         # .canvas 文档和 FileView
│   │   ├── sync/           # OPFS 的 GitHub/WebDAV 单向拉取、WebDAV 直连
│   │   └── ...             # 文件树、双链、标签、搜索、预览等核心插件
│   ├── tasks/              # MetadataCache 任务汇总、过滤方案和 TaskView
│   ├── projects/           # 项目发现、任务归属、持久过滤和 ProjectView
│   └── ...                 # Calendar、Excalidraw、图谱等独立插件
├── settings/               # 设置注册、控件和持久化策略
├── lib/
│   ├── cm6/                # 与具体插件解耦的 Markdown 解析字段和工具
│   └── db/                 # 通用 IndexedDB 打开、关闭、request 与 transaction 生命周期
├── drag/                   # 拖拽 Session
├── fileManager.ts          # 文件操作用例层
├── commands.ts             # 命令与快捷键
└── events.ts               # 类型化事件基础设施

test/                       # 与 src 模块对应的 Node 测试
```

## 后续开发约束

- 新增存储后端时，实现 `VaultAdapter`，为每个实际 Vault 提供稳定且唯一的 `cacheKey`，并补齐读写、事件、扫描和观察能力测试；不要复制一套新的 `Vault`。
- 不要直接从 View 或插件操作 `FileSystemDirectoryHandle`；所有文件变更必须经过 `Vault`。
- 不要把 MetadataCache 的 path 或 metadata 写入 IndexedDB。通用数据库生命周期放在 `lib/db`；业务表定义和数据校验留在对应的 Vault adapter 或插件中。
- path/metadata Map、change journal、归档基线和 Vault 文档读写都属于 `MetadataCache`；不要重新引入 App 级数据库或独立归档服务。
- 修改归档 HEAD 时必须同时维护 `headHash/tipHash/checkpointHash/generation` 基线；仅比较 checkpoint 无法区分共享 checkpoint 的不同 delta 链。
- 不要把 Token、密码、授权句柄写入 `.cnote`，也不要通过同步插件上传这些数据。
- 修改文件排除规则时，必须同时覆盖完整扫描和增量文件树更新路径。
- 同步写入后要让 Vault 事件、MetadataCache 和打开的 View 收敛，不能只更新远程 catalog。
- 新增插件注册点时必须返回或登记清理函数，保证禁用插件和切换 Vault 后没有残留监听。
- 插件内部 UI 更新优先使用自己的 DOM/CM6 state；只有 Split/Tabs/Leaf 或外围区域发生变化时才触发 Workspace layout render。
- 任何写入 Workspace state 的对象都必须是可 JSON 序列化数据；VaultNode 含有 `parent/children` 循环引用，只能转换成稳定的 path 描述后用于 state 或拖拽 payload。
- 新增文件打开入口时统一调用 `Workspace.openFile()`，不要直接创建重复文件 Leaf，也不要让 `App` 代理文件 View 的打开逻辑。
- 新增 Markdown 模式时优先使用插件自定义 state；只有所有 FileView 都共同支持的语义才扩展 `FileViewMode`。
- 需要在 UI 出现前生效的 Vault 配置，必须在 `App.start()` 的配置初始化阶段读取。
- 修改 App 启动顺序时，应验证冷启动、权限失效、Vault 切换、同步后重启和页面关闭刷新状态五条路径。

## 测试建议

功能修改至少覆盖对应模块测试，并执行：

```bash
pnpm build
pnpm test
```

存储与同步改动还应重点覆盖：不同 `cacheKey` 的设备数据隔离、OPFS 重名、目录权限变化、首次同名冲突、本地/远程同时修改、非法远程路径、`.cnote` 优先下载以及 MetadataCache HEAD 发布顺序。

Workspace 或插件改动应优先运行相邻测试，例如 `workspace.test.ts`、`fileTree.test.ts`、`embedExtension.test.ts`、`tableEditor.test.ts`、`recall.test.ts` 和 `plugins.test.ts`。涉及 View state 时同时验证刷新恢复、标签打开去重、嵌入销毁和 JSON 序列化；涉及 Markdown 保存时同时验证 frontmatter 格式化、MetadataCache 快速提交和 `Ctrl/Cmd+S`。
