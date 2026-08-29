# Cnote

Cnote 是一个运行在浏览器中的 Vault 笔记应用。Vault 可以来自用户授权的本地文件夹，也可以位于浏览器的 OPFS；一个 `App` 永久绑定一个 Vault，并直接持有编辑器、工作区、MetadataCache、设置和插件等运行服务。

本文记录当前代码的实际运行框架、组件职责和开发边界。修改启动流程、存储、metadata 或插件前，建议先阅读“启动与关闭时序”“数据存放位置”和“开发约束”。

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
  Gate --> Adapter[Vault Adapter<br/>本地文件夹 / OPFS<br/>files + watchers]
  Main --> App[App<br/>单 Vault 运行实例]
  Adapter --> Vault

  App --> Vault[Vault<br/>adapter + fileMap + root]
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
- 一个 `App` 实例只对应一个 Vault。切换 Vault 时必须关闭并丢弃旧 App，再创建新 App。
- 所有文件操作统一走 `Vault` 抽象，功能代码不应直接操作本地目录句柄或 OPFS 句柄。
- `Vault` 是 App 持有的文件整体，组合底层 adapter，并负责规范化 `fileMap`、`root` 与查询接口。
- `MetadataCache` 对外只暴露 path→metadata；内容 hash、去重、文件身份校验和增量 change journal 都是内部实现。
- 反链、已解析链接、标签汇总等派生数据只在当前 App 内存中计算；`App.config.metadataCachePath` 指向基础缓存的持久化与同步位置，默认是 `.cnote/metadataCache`。
- IndexedDB 只保存同步凭据、`base/local/remote` 下载确认 revision、OPFS 操作意图、待发布本地变更和 Vault 历史等设备侧数据，不保存 MetadataCache 的 path 或 metadata。
- 插件通过公开注册接口扩展功能，并将清理函数交给插件生命周期管理。

## 启动、切换与关闭时序

### 浏览器启动

入口位于 `src/main.ts`：

1. 从浏览器 IndexedDB 读取上一次打开的 Vault 类型。
2. 本地文件夹 Vault 尝试静默恢复已授权的目录句柄；OPFS Vault 尝试打开上次记录的命名根目录。
3. 无历史记录、权限需要重新授权或 Vault 已不存在时，显示 Vault Gate。
4. Vault Gate 将“本地文件”和“OPFS”并列展示，并分别列出历史 Vault。
5. 用户选择 Vault 后，Vault Gate 把 `local` 或 `opfs` 启动条件连同 Vault 交给 `main.ts`，再通过串行的 App 切换队列创建新 `App`，避免快速切换时出现两个并行 App。

OPFS Vault 的物理位置是：

```text
navigator.storage.getDirectory()
└── cnote-vaults
    ├── <vault-name-a>
    └── <vault-name-b>
```

新建 OPFS Vault 前必须输入合法且不重复的名称。名称同时参与生成设备侧 `cacheKey`，用于隔离不同 Vault 的 IndexedDB 数据。

### `App.start()`

`src/App.ts` 是单 Vault 的组合根，启动顺序有意保持严格：

`new App(container, vault)` 只记录挂载容器和 Vault，不创建 Workspace、MetadataCache 或插件。所有运行服务统一由 `start()` 创建；App 不支持关闭后再次启动，切换 Vault 时应创建新 App。

正式启动必须由 `main.ts` 调用 `app.start({ condition })`。`condition` 只有 `local` 和 `opfs` 两种：前者使用用户授权的本地文件夹；后者使用 `cnote-vaults/<vault-name>` 下名称不重复的浏览器根目录。WebDAV/GitHub 不是 App 启动类型，而是 OPFS App 启动后加载的内置 SyncPlugin 配置。

1. 用 main 传入的 adapter 创建 `Vault`；此时不创建 MetadataCache、Workspace 或插件。
2. 通过 Vault 创建并完整读取 `.cnote` 配置，在 UI 出现前应用主题、Vault 设置和扫描规则。
3. `Vault.initialize()` 读取当前所有用户文件，建立唯一的 `fileMap`、`root` 和父子引用，同时把扫描条目暴露到 `adapter.files`。
4. 调用 `MetadataCache.create(vault, { archivePath: app.config.metadataCachePath })` 创建本 App 独占的缓存、变更日志和归档基线；工厂方法内部自动从配置位置导入 checkpoint 与 delta，调用方不负责启动导入。
5. `MetadataCache` 把导入记录与实际文件 stat 合并，解析需要更新的 Markdown，并在内存中重建反链、链接解析和标签汇总；格式错误时直接清理并根据本地文件重建。
6. 创建 Workspace、FileManager、命令与设置服务，再加载插件。
7. 插件加载完成后挂载 Workspace DOM，并启动原生文件观察或周期校验。

`.cnote` 中同步下载的新配置不会替换正在运行的内存快照，而是在下次 App 启动时生效。

### 切换 Vault

插件或设置页通过 `App.requestVaultSwitch()` 发出请求。`main.ts` 负责：

1. 完整关闭当前 App。
2. 清除当前调试暴露和旧 App 引用。
3. 重新显示同时包含本地文件与 OPFS 的 Vault Gate。
4. 选择后创建一个全新的 App。

不要在现有 App 实例上替换 `app.vault`。Workspace、MetadataCache、插件数据和监听器都由这个 App 持有，必须随 App 一起销毁和重建。

### 关闭 App

`App.close()` 是 App 唯一的终止入口。调用方必须 `await` 它保存所有可编辑 View、刷新 `.cnote` 配置，并将 MetadataCache 变更导出到配置的缓存位置；落盘完成后，它再按顺序卸载插件、文件观察器、Workspace、Vault 文件树及其余服务。重复调用会复用同一个关闭 Promise。App 不提供同步 `dispose()`，避免调用方在缓存尚未写完时就切换 Vault；子服务仍通过各自的同步 dispose/unload 清理监听、定时器和 DOM 挂载点。

## 组件分工

| 组件 | 主要文件 | 职责 | 不应承担的职责 |
| --- | --- | --- | --- |
| 启动入口 | `src/main.ts` | 恢复上次 Vault、展示 Gate、串行关闭旧 App 并创建新 App | 文件业务、metadata 和插件逻辑 |
| Vault Gate | `src/vaultGate.ts` | 展示本地/OPFS 入口、历史记录、授权与命名创建 | 初始化 App 内部服务 |
| App | `src/App.ts` | 组合并管理一个 Vault 的 MetadataCache、Workspace、内置插件、浏览器生命周期和后台文件维护 | 具体视图渲染、远程协议实现或跨 App 全局状态 |
| Adapter 抽象 | `src/vault/adapters/VaultAdapter.ts` | 文件 I/O、扫描、能力声明、文件变化事件、`files` 扫描快照与 `watchers` 打开路径 | 解析 Markdown、持有 Workspace 或 MetadataCache 归档 |
| 本地适配器 | `src/vault/adapters/local.ts` | File System Access I/O、目录句柄历史、权限恢复、文件观察 | OPFS 命名空间和远程同步 |
| OPFS 适配器 | `src/vault/adapters/opfs.ts` | 命名 Vault、OPFS I/O、操作意图、远程清单、按需下载和待发布本地变更 | WebDAV/GitHub 协议、凭据与下载确认状态 |
| OPFS 远程源接口 | `src/vault/adapters/opfs/RemoteFileSource.ts` | 定义 OPFS 所需的远程 list/read/revision 能力 | 配置界面、协议认证或 Vault 文件树 |
| Vault | `src/vault/vault.ts` | 组合 adapter，拥有 `fileMap`、`root`、规范化父子引用和文件树更新 | 持久化 Markdown metadata |
| 文件树扫描 | `src/vault/scanFileTree.ts` | 通过 adapter 扫描目录并生成文件树批次 | metadata 解析或缓存持久化 |
| Vault 配置 | `src/vault/config.ts` | `.cnote` 配置快照、文件排除规则的解析和路径过滤 | Markdown metadata 或远程协议 |
| MetadataCache | `src/metadata/` | 对外提供 path→metadata，内部属性维护内容身份、运行时双链、archive base 与 changeLog | 物理文件树真相或设备凭据 |
| MetadataCache 归档函数 | `src/metadata/cache/` | 以纯函数计算 checkpoint/delta、校验 hash 链；I/O 函数只通过 Vault 读写配置路径 | 持有 App 状态、IndexedDB 持久化或文件树扫描 |
| Workspace | `src/workspace/` | 左/中/右区域、Split/Tabs/Leaf 布局、View 生命周期、导航与布局持久化 | 直接读写浏览器文件系统 |
| View 组件 | `src/components/` | 文件 View、可编辑 View、Modal、Menu、Notice 等 UI 基类 | 全局 App 管理 |
| FileManager | `src/fileManager.ts` | 面向 Workspace 的文件创建、重命名、删除和打开协作 | 绕过 Vault 适配器写文件 |
| PluginManager | `src/plugins/plugins.ts` | 插件加载、启停、注册清理和插件状态持久化 | 直接决定 Workspace DOM 结构 |
| Commands | `src/commands.ts` | 命令注册、可用性判断和快捷键分发 | 保存插件私有配置 |
| Settings | `src/settings/` | 设置分类、控件、设备设置与 Vault 设置 | 存储同步密钥到 `.cnote` |
| Drag | `src/drag/` | 当前 App 内的拖拽 Session 和 Vault entry payload | 跨 Vault 共享运行状态 |
| Sync 插件 | `src/plugins/core/sync/` | 实现 GitHub/WebDAV 远程源、设备侧配置、三方 revision 和安全拉取 | Vault 文件树、metadata 或通用文件 I/O |
| Bases 插件 | `src/plugins/core/bases/` | 独立处理 `.base` YAML、MetadataCache 查询、内嵌 Base 与可编辑文件视图 | Canvas 文档、文件树或额外数据库 |
| Canvas 插件 | `src/plugins/core/canvas/` | 独立处理 `.canvas` JSON、节点/连线编辑和画布视口状态 | Base 查询、Markdown metadata 或文件同步 |

## Vault 与 MetadataCache 体系

### `Vault`

底层 adapter 是本地文件夹和 OPFS 必须遵守的存储接口，提供：

- `list/read/readBinary/write/writeBinary/stat/mkdir/rename/remove`；
- 可选的批量 `scanAll()`；
- 可选的 `startWatching()`；
- `create/modify/delete/rename/rescan` 文件变化事件；
- `files: Map<path, ScannedVaultEntry>`，保存最近一次扫描得到的文件与文件夹条目；
- `watchers: Map<path, referenceCount>`，记录当前被一个或多个 FileView 打开的路径。

适配器完成写操作后必须发布准确的变化事件。`Vault` 组合 adapter，对 App 提供统一 I/O，并增量维护文件树、metadata 和当前打开的 View。

### `Vault` 文件树

`Vault.fileMap` 是“本次扫描确认 Vault 中存在哪些路径”的结构化真相。根目录以空路径 `''` 存在，`vault.root === vault.fileMap.get('')`。每个文件和文件夹只创建一个规范对象；文件夹的 `children` 和节点的 `parent` 直接引用 `fileMap` 中的同一对象，不能复制条目。顶层节点同样直接保存在 `root.children`。

文件浏览器从 `Vault.root.children` 开始渲染，默认只生成顶层条目；用户展开文件夹后才沿该节点的 `children` 递归生成下一层。已展开的文件夹路径属于 FileTree View state，随 Workspace 布局保存和恢复，不另建文件树缓存，也不通过 MetadataCache 获取路径。

Vault 直接维护运行时文件树和 adapter 的扫描快照；它不解析或持久化 metadata。完整扫描和增量事件必须使用相同的排除规则；`.cnote` 始终排除在用户文件树之外。

### `MetadataCache`

`MetadataCache` 只处理已进入 `Vault.fileMap` 的文件。外部通过 `get(path)`、`has(path)`、`entries()` 和 `values()` 使用 path→metadata API，得到 frontmatter、aliases、wiki links、tags 和 list/task 等解析结果，返回值不包含 hash。内部用 path→hash 判断文件内容身份，并用 hash→metadata 共享相同内容的解析结果；当 path 对应的 hash 改变时，MetadataCache 会自动解析或复用 metadata，并同步更新 path API。

业务层只有 `MetadataCache` 一个入口，不为 path 和 metadata 分别创建 Store 服务。两者只是类内部的 typed collection：保存时先安装新 hash 对应的 metadata，再切换 path 引用，最后统一清理已无任何 path 引用的旧 hash。

反链、已解析/未解析链接、按文件名/别名查找以及标签汇总不写入归档，而是在每次启动时由基础缓存重新计算。文件树需求查询 `Vault`；语义搜索、标签、反链等需求查询 `MetadataCache`。不要为了取得文件列表触发 Markdown 内容解析。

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
| OPFS 恢复意图 | `cnote-opfs-state` IndexedDB 的 `operation-intents` | 否 | 保证中断的 write/rename/remove 可以在下次打开时恢复 |
| 最近本地目录句柄和上次 Vault | `cnote` IndexedDB | 否 | 用于启动恢复和 Gate 历史列表 |
| 设备显示/扫描偏好 | `localStorage` | 否 | 不应改变 Vault 在其他设备的行为 |

`VaultConfigStore` 在内存中提供同步的 `StorageLike` 快照，底层异步写回 `.cnote/*.json`。需要跟随 Vault 的新配置应接入它；凭据、权限句柄和纯设备偏好不得接入它。

### Workspace 主题

主题采用“内置主题 + 覆盖变量”模型。`src/theme.ts` 负责读取、保存和应用当前外观，`src/themeExtension.ts` 定义允许扩展的变量、默认 Workspace 尺寸以及主题文件格式。内置主题提供深色、云白、深海蓝、松林绿、蔷薇雾、暖纸和高对比七组完整配色；用户在外观设置中修改的颜色、字号、正文宽度、Ribbon、标签栏、状态栏、圆角和分隔条尺寸只作为覆盖值保存。

主题可导出为 `*.cnote-theme.json`：

```json
{
  "version": 1,
  "name": "我的主题",
  "baseTheme": "dark",
  "values": {
    "--color-accent": "#7f6df2",
    "--workspace-content-width": "960px"
  }
}
```

导入时只接受 `themeExtension.ts` 中声明的变量及其合法取值，不允许主题文件注入任意 CSS、外部 URL 或选择器。恢复默认会清空覆盖值并重新使用当前内置主题，不影响独立配置的背景图片。新增可编辑变量时，应同时补充变量声明、校验范围、CSS 默认值和主题测试；Workspace 组件应消费 CSS 变量，不直接读取外观配置。

背景图片不以内嵌 Data URL 写入 `appearance.json`。用户选择图片后，App 通过当前 Vault 将二进制复制到 `.cnote/backgrounds/`，重名时生成不重复文件名；`appearance.json` 只记录当前选中的内部路径。App 启动时读取该文件生成临时浏览器显示地址，切换图片或关闭 App 时释放旧地址。设置页会枚举目录中已保存的图片，关闭背景只取消当前选择，不删除原文件。

## Workspace 与 View

Workspace 的数据模型位于 `src/workspace/model.ts`，以 `SplitNode -> TabsNode -> LeafNode` 表示布局。`Workspace` 负责改变模型和分发事件，`mountWorkspace()` 负责 DOM 渲染与交互，`WorkspaceLeaf` 是 View 可使用的受限运行时桥。

新增内容展示通常应当：

1. 实现 `View`、`ItemView` 或 `FileView` 子类；需要保存的文本格式优先继承 `TextFileView`。
2. 在插件 `onload()` 中使用 `registerView()` 注册 View factory。
3. 文件类型还需通过 `registerFileViewType()` 建立扩展名到 View type 的映射。
4. 通过 `Workspace.openFile()`、`createLeaf()` 或插件 API 打开，不直接修改布局 DOM。
5. 在 View 卸载时释放编辑器实例、事件监听和其他资源。

Workspace 的持久状态只保存可序列化布局和 View state；临时 DOM、编辑器实例、导航栈等运行时对象不能写入配置。

文件视图的继承层次是 `View -> ItemView -> FileView -> EditableFileView -> TextFileView`。`.base` 和 `.canvas` 都是 Vault 中的文本文件，因此各自由独立核心插件注册，并使用 `TextFileView` 统一处理读取、dirty 状态、延迟保存、关闭前保存和错误提示。Base 文件只保存 YAML 查询与视图配置；当前选择的 Base 视图和源码面板开关保存在 leaf state。Canvas 文件只保存 JSON Canvas 的 nodes/edges；平移、缩放和选择状态属于 Workspace，不写回 `.canvas`。

文件类型仍通过普通的 `registerView()` 注册唯一 factory，`registerFileViewType()` 只建立扩展名到 View type 的映射。Workspace 不保存“编辑 factory”和“预览 factory”，也不负责生成文件页面里的 DOM；插件创建的同一个 View 实例根据 state 自己选择渲染方式。

所有 `FileView` state 都显式包含 `mode` 与 `embedded`。只读 `FileView` 始终归一化为 `{ mode: 'view' }`，但既可以作为普通标签页，也可以用 `{ embedded: true }` 嵌入其他页面。`EditableFileView` 默认 `{ mode: 'edit', embedded: false }`，并支持在 `'edit'` 与 `'view'` 间切换。标签页右键“预览模式”只更新当前 Leaf state 并调用同一实例的 `setState()`；进入预览前先保存，路径、Viewport 和插件自定义 state 均继续保留。

Markdown `![[path]]` 根据扩展名找到已注册 factory，创建一个不进入布局树的临时 View，并传入 `{ path, mode: 'view', embedded: true }`；嵌入销毁时同时释放该 View。Markdown 的标题或块引用仍由只读 CM6 截取指定片段，路径没有扩展名时只补全为 `.md` 后解析。Markdown、Base、Canvas 与 Excalidraw 都在各自插件内部响应模式变化；PDF、图片等不可编辑类型只需实现 `FileView`。

## 插件体系

插件入口位于 `src/plugins/plugins.ts`。每个插件类需要静态 `manifest` 并继承 `Plugin`：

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
      callback: () => this.app.openViewTab('example-view', 'Example'),
    })
  }
}
```

插件可以注册 View、Ribbon、命令、设置页、文件扩展名、CodeMirror 扩展和跨插件 API。注册方法会把清理函数挂到 `Component`，禁用插件或切换 Vault 时统一撤销。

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

- 核心插件：每次启动无条件加载，不在设置页显示且不可禁用。
- 可选插件：由 `.cnote/community-plugins.json` 保存启停状态，默认行为由 `manifest.defaultEnabled` 决定。

如果插件需要跨设备数据，使用 `loadData/saveData`；如果数据包含 Token、密码、目录句柄或只对本设备有效，应建立按 `vault.cacheKey` 隔离的设备存储。

## 同步插件现状

同步能力位于 `src/plugins/core/sync/`，只在以 `opfs` 条件启动的 App 中加载。未配置同步时，OPFS Vault 仍然完全离线可用。插件的 WebDAV 账号/密码、Bearer Token 或 GitHub Token 从当前 OPFS Vault 的设备侧配置读取；GitHub 公开仓库可以不填写 Token。当前同步只读取远程文件，并把下载内容写入 main 已创建或打开的命名 OPFS 根目录。

远程协议实现 `RemoteFileSource`，并由 SyncPlugin 注入 `OpfsVault`。Vault 和 MetadataCache 不依赖 GitHub/WebDAV。OPFS 保存最新远程清单；本地没有某个已知远程文件时，`read/readBinary` 可以只下载该文件。设置页的“同步下载”目前仍会批量拉取所有需要更新的文件。

当前同步模型是安全优先的单向拉取：

1. WebDAV 或 GitHub provider 获取远程完整文件列表。
2. 校验路径、重复项、revision 和文件大小。
3. 优先下载 `.cnote` 配置与 MetadataCache 归档，再下载普通文件，最后处理缓存 `HEAD.json`。
4. 同步插件使用自己 IndexedDB 中的下载确认状态比较 revision。`base` 是上次确认一致时的 `{ local, remote }` revision 对；`local` 是当前 OPFS 文件身份；`remote` 是当前 GitHub blob SHA 或 WebDAV ETag/修改信息。
5. 仅远端变化时下载并推进 base；本地变化时不覆盖，远端也变化或首次遇到同名本地文件时保留本地文件并报告冲突。远端缺失记录为 `remote: null`，但不会据此删除本地文件。
6. 下载结束后让 Vault 刷新 `fileMap`，调用 MetadataCache `reload()`，再按本地文件状态校验 path→metadata 并重算运行时双链等派生数据。

OPFS 的普通 write/rename/remove 会把文件级 set/remove 合并到自己的 `pending-file-changes`；远程下载使用不写该日志的专用入口，为后续上传提供明确边界。当前明确不做：上传、删除本地独有文件、根据远程缺失删除文件、自动解决内容冲突。扩展同步协议时应实现 `RemoteFileSource`，且凭据和下载确认状态必须保留在同步插件的设备侧存储。

## 目录结构

```text
src/
├── main.ts                 # 浏览器入口与 App/Vault 切换
├── App.ts                  # 单 Vault 运行实例与组合根
├── vaultGate.ts            # Vault 选择和历史记录 UI
├── vault/                  # Vault 整体、Adapter 抽象、配置与内部树扫描
├── metadata/               # MetadataCache、内存 Map、变更日志与增量归档
├── workspace/              # 布局模型、运行时、渲染和交互
├── theme.ts                # 内置主题、外观持久化与运行时应用
├── themeExtension.ts       # 可扩展变量、主题包导入导出与校验
├── components/             # View 与通用 UI 基类
├── plugins/                # 插件框架和内置插件
├── settings/               # 设置注册、控件和持久化策略
├── lib/db/                 # 通用 IndexedDB 打开、关闭、request 与 transaction 生命周期
├── plugins/core/sync/syncStorage.ts # 同步插件私有的凭据和下载确认状态
├── vault/adapters/opfsState.ts      # OPFS 恢复意图与待发布本地文件变更
├── vault/scanFileTree.ts   # Vault 文件树扫描算法
├── drag/                   # 拖拽 Session
├── fileManager.ts          # 文件操作用例层
├── commands.ts             # 命令与快捷键
└── events.ts               # 类型化事件基础设施

test/                       # 与 src 模块对应的 Node 测试
docs/                       # 专项设计、计划和 API 文档
```

## 后续开发约束

- 新增存储后端时，实现 `Vault`，为每个实际 Vault 提供稳定且唯一的 `cacheKey`，并补齐写操作事件和扫描能力测试。
- 不要直接从 View 或插件操作 `FileSystemDirectoryHandle`；所有文件变更必须经过 `Vault`。
- 不要把 MetadataCache 的 path 或 metadata 写入 IndexedDB。通用数据库生命周期放在 `lib/db`；业务表定义和数据校验留在对应的 Vault adapter 或插件中。
- path/metadata Map、change journal、归档基线和 Vault 文档读写都属于 `MetadataCache`；不要重新引入 App 级数据库或独立归档服务。
- 修改归档 HEAD 时必须同时维护 `headHash/tipHash/checkpointHash/generation` 基线；仅比较 checkpoint 无法区分共享 checkpoint 的不同 delta 链。
- 不要把 Token、密码、授权句柄写入 `.cnote`，也不要通过同步插件上传这些数据。
- 修改文件排除规则时，必须同时覆盖完整扫描和增量文件树更新路径。
- 同步写入后要让 Vault 事件、MetadataCache 和打开的 View 收敛，不能只更新远程 catalog。
- 新增插件注册点时必须返回或登记清理函数，保证禁用插件和切换 Vault 后没有残留监听。
- 需要在 UI 出现前生效的 Vault 配置，必须在 `App.start()` 的配置初始化阶段读取。
- 修改 App 启动顺序时，应验证冷启动、权限失效、Vault 切换、同步后重启和页面关闭刷新状态五条路径。

## 测试建议

功能修改至少覆盖对应模块测试，并执行：

```bash
pnpm build
pnpm test
```

存储与同步改动还应重点覆盖：不同 `cacheKey` 的设备数据隔离、OPFS 重名、目录权限变化、首次同名冲突、本地/远程同时修改、非法远程路径、`.cnote` 优先下载以及 MetadataCache HEAD 发布顺序。
