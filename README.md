# Cnote

Cnote 是一个运行在浏览器中的 Vault 笔记应用。Vault 可以来自用户授权的本地文件夹，也可以位于浏览器的 OPFS；编辑器、工作区、索引、metadata、设置和同步能力都围绕当前打开的单个 Vault Session 运行。

本文记录当前代码的实际运行框架、组件职责和开发边界。修改启动流程、存储、索引或插件前，建议先阅读“启动与关闭时序”“数据存放位置”和“开发约束”。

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
  Main[main.ts<br/>应用入口与 Session 切换] --> Gate[vaultGate.ts<br/>Vault 选择页]
  Gate --> Adapter[Vault Adapter<br/>本地文件夹 / OPFS]
  Main --> App[App<br/>单 Vault Session 组合根]
  Adapter --> App

  App --> Vault[Vault<br/>统一文件 I/O 与事件]
  App --> Index[VaultIndex<br/>目录与文件身份索引]
  App --> Metadata[MetadataCache<br/>Markdown 语义索引]
  App --> Workspace[Workspace<br/>布局、Leaf 与 View 生命周期]
  App --> Plugins[PluginManager<br/>核心与可选插件]
  App --> Services[FileManager / Commands / Settings / Drag]

  Vault <--> Index
  Index --> Metadata
  Plugins --> Workspace
  Plugins --> Vault
  Plugins --> Metadata

  Index --> IDB[(IndexedDB<br/>设备侧缓存)]
  Metadata --> IDB
  Vault --> Cnote[(Vault/.cnote<br/>可迁移配置与索引归档)]
  Plugins --> Cnote
```

核心原则是：

- `main.ts` 管理“打开哪个 Vault”以及 App Session 的替换，不承载业务功能。
- 一个 `App` 实例只对应一个 Vault。切换 Vault 时必须关闭旧 App，再创建完整的新 Session。
- 所有文件操作统一走 `Vault` 抽象，功能代码不应直接操作本地目录句柄或 OPFS 句柄。
- `VaultIndex` 负责文件树和文件身份；`MetadataCache` 负责 Markdown 内容语义。两者职责不可互换。
- IndexedDB 中的索引是当前设备的运行缓存；`.cnote` 中的配置和数据库归档属于 Vault，可随 Vault 同步。
- 插件通过公开注册接口扩展功能，并将清理函数交给插件生命周期管理。

## 启动、切换与关闭时序

### 浏览器启动

入口位于 `src/main.ts`：

1. 从浏览器 IndexedDB 读取上一次打开的 Vault 类型。
2. 本地文件夹 Vault 尝试静默恢复已授权的目录句柄；OPFS Vault 尝试打开上次记录的命名根目录。
3. 无历史记录、权限需要重新授权或 Vault 已不存在时，显示 Vault Gate。
4. Vault Gate 将“本地文件”和“OPFS”并列展示，并分别列出历史 Vault。
5. 用户选择 Vault 后，通过串行的 Session 队列创建 `App`，避免快速切换时出现两个并行 Session。

OPFS Vault 的物理位置是：

```text
navigator.storage.getDirectory()
└── cnote-vaults
    ├── <vault-name-a>
    └── <vault-name-b>
```

新建 OPFS Vault 前必须输入合法且不重复的名称。名称同时参与生成设备侧 `cacheKey`，用于隔离不同 Vault 的 IndexedDB 数据。

### `App.start()`

`src/App.ts` 是单 Vault Session 的组合根，启动顺序有意保持严格：

1. 初始化 `VaultConfigStore`，创建并读取 `.cnote` 配置快照。
2. 在 UI 创建前读取 Vault 设置并应用主题，恢复 Workspace 布局。
3. 创建 `VaultIndex`、`MetadataCache`、`DatabaseArchive`、`FileManager`、命令、设置等 Session 服务。
4. 将 Vault 绑定到索引、metadata 和文件管理器，并尝试导入 `.cnote/index/database`。OPFS 的待处理文件操作已在适配器打开 Vault 时恢复。
5. 加载核心插件和已启用的可选插件。
6. 插件加载完成后挂载 Workspace DOM，避免显示半初始化界面。
7. UI 可交互后启动持续文件维护：有原生观察器时定期校验，没有观察器时轮询扫描。

`.cnote` 中同步下载的新配置不会替换正在运行的内存快照，而是在下次 App 启动时生效。

### 切换 Vault

插件或设置页通过 `App.requestVaultSwitch()` 发出请求。`main.ts` 负责：

1. 完整关闭当前 App。
2. 清除当前调试暴露和 Session 引用。
3. 重新显示同时包含本地文件与 OPFS 的 Vault Gate。
4. 选择后创建一个全新的 App Session。

不要在现有 App 实例上替换 `app.vault`。Workspace、缓存、插件数据和监听器都以 Vault 为隔离单位，必须随 Session 一起重建。

### 关闭 Session

`App.close()` 会保存所有可编辑 View，刷新 `.cnote` 配置、VaultIndex 和 MetadataCache，导出数据库归档，然后按顺序卸载插件、文件观察器、Workspace、索引及其余服务。新增长期监听、定时器或 DOM 挂载点时，必须接入相应组件的 dispose/unload 生命周期。

## 组件分工

| 组件 | 主要文件 | 职责 | 不应承担的职责 |
| --- | --- | --- | --- |
| 启动入口 | `src/main.ts` | 恢复上次 Vault、展示 Gate、串行替换 App Session | 文件业务、索引和插件逻辑 |
| Vault Gate | `src/vaultGate.ts` | 展示本地/OPFS 入口、历史记录、授权与命名创建 | 初始化 App 内部服务 |
| App | `src/App.ts` | 组装并管理一个 Vault 的全部运行时服务 | 具体视图渲染或远程协议实现 |
| Vault 抽象 | `src/vault/vault.ts` | 文件 I/O、扫描、能力声明、文件变化事件、索引查询门面 | 解析 Markdown 或保存 UI 状态 |
| 本地适配器 | `src/vault/adapters/local.ts` | File System Access I/O、目录句柄历史、权限恢复、文件观察 | OPFS 命名空间和远程同步 |
| OPFS 适配器 | `src/vault/adapters/opfs.ts` | 命名 Vault、OPFS I/O、操作意图和崩溃恢复 | WebDAV/GitHub 协议 |
| VaultIndex | `src/vault/index/` | 路径树、文件 stat/identity、排除规则、增量变化、设备缓存 | frontmatter、链接、标签解析 |
| MetadataCache | `src/metadata/` | Markdown frontmatter、链接、反链、标签、列表和内容哈希缓存 | 物理文件树真相 |
| 数据库归档 | `src/lib/db/DatabaseArchive.ts` | 在 IndexedDB 的 path/metadata 与 `.cnote/index/database` 间增量导入导出 | 同步远程文件或保存凭据 |
| Workspace | `src/workspace/` | 左/中/右区域、Split/Tabs/Leaf 布局、View 生命周期、导航与布局持久化 | 直接读写浏览器文件系统 |
| View 组件 | `src/components/` | 文件 View、可编辑 View、Modal、Menu、Notice 等 UI 基类 | 全局 Session 管理 |
| FileManager | `src/fileManager.ts` | 面向 Workspace 的文件创建、重命名、删除和打开协作 | 绕过 Vault 适配器写文件 |
| PluginManager | `src/plugins/plugins.ts` | 插件加载、启停、注册清理和插件状态持久化 | 直接决定 Workspace DOM 结构 |
| Commands | `src/commands.ts` | 命令注册、可用性判断和快捷键分发 | 保存插件私有配置 |
| Settings | `src/settings/` | 设置分类、控件、设备设置与 Vault 设置 | 存储同步密钥到 `.cnote` |
| Drag | `src/drag/` | 当前 App 内的拖拽 Session 和 Vault entry payload | 跨 Vault 共享运行状态 |
| Sync 插件 | `src/plugins/core/sync/` | OPFS Vault 的设备侧远程配置、远程列表和按需拉取 | 上传、远程删除或通用文件 I/O |

## Vault 与索引体系

### `Vault`

`Vault` 是所有存储实现必须遵守的统一接口，提供：

- `list/read/readBinary/write/writeBinary/stat/mkdir/rename/remove`；
- 可选的批量 `scanAll()`；
- 可选的 `startWatching()`；
- `create/modify/delete/rename/rescan` 文件变化事件；
- 绑定 `VaultIndex` 后的 `getEntry/getChildren/getFiles/getMarkdownFiles` 查询门面。

适配器完成写操作后必须发布准确的变化事件。上层依靠这些事件增量维护文件树、metadata 和当前打开的 View。

### `VaultIndex`

`VaultIndex` 是“Vault 中存在哪些路径”的结构化真相。它维护路径、类型、mtime、size、可选源 revision 和内容哈希，并将快照保存到以 `vault.cacheKey` 隔离的 IndexedDB。

启动时可以先恢复设备缓存供文件树快速显示，再在后台校验文件系统。完整扫描、缓存恢复和增量事件都必须使用相同的排除规则；`.cnote` 始终作为运行时内部目录排除在用户文件索引之外。

### `MetadataCache`

`MetadataCache` 只处理已进入 VaultIndex 的文件。对 Markdown，它按内容哈希缓存 frontmatter、aliases、wiki links、tags 和 list/task 信息，并生成反链、已解析链接和未解析链接索引。

文件树需求优先查询 `VaultIndex`；语义搜索、标签、反链等需求查询 `MetadataCache`。不要为了取得文件列表触发 Markdown 内容解析。

### `DatabaseArchive`

设备侧 IndexedDB 是快速运行数据库，`.cnote/index/database` 是可迁移归档。`MapDatabase` 以 `vault.cacheKey` 作为 namespace，管理相互隔离的 `path` 和 `metadata` 两个 Map；归档引擎只认识 namespace、collection、key 和 JSON value，不依赖 `VaultIndex` 或 `MetadataCache` 类型。

每次 Map 写入都会在同一 IndexedDB 事务中更新按 key 合并的 change journal，并使用 Vault 级单调 revision 防止旧导出确认误删后续修改。每个 namespace 还保存唯一归档基线：

```ts
{
  headHash,
  tipHash,
  checkpointHash,
  generation,
}
```

普通增量导出只需比较本地基线与当前 HEAD，再根据 change journal 生成 delta，不读取完整 checkpoint。基线不一致时，才读取 checkpoint/delta、导入远端 Map，并重放尚未导出的本地变化。

归档使用 HEAD、checkpoint 和 delta 文档，并通过内容哈希和发布确认避免部分写入成为有效版本。HEAD 同时记录两个 collection 的 root hash 和记录数：

```text
.cnote/index/database/
├── HEAD.json
├── checkpoints/<hash>.json
└── deltas/<hash>.json
```

导入归档时会保留并重放当前设备尚未发布的本地变化。`path` 和 `metadata` 都属于可重建缓存，不提供旧格式迁移；记录、state、HEAD 或 hash 链格式不合法时，清理当前 Vault 的两个 Map、journal 和归档目录，再从本地文件重新扫描生成。归档是索引传输机制，不取代对本地文件身份的校验。

## 配置和数据存放位置

不同数据必须按照生命周期和安全属性选择存放位置：

| 数据 | 存放位置 | 是否随 Vault 迁移 | 说明 |
| --- | --- | --- | --- |
| Workspace 布局 | `.cnote/workspace.json` | 是 | 由 `VaultConfigStore` 预加载并延迟刷新 |
| 外观 | `.cnote/appearance.json` | 是 | UI 挂载前读取 |
| 可选插件启停 | `.cnote/community-plugins.json` | 是 | 核心插件不在此列表中 |
| Vault 设置 | `.cnote/settings.json` | 是 | 当前包含索引排除规则 |
| 插件数据 | `.cnote/plugins/<plugin-id>/data.json` | 是 | 通过 `Plugin.loadData/saveData` 访问 |
| path/metadata 归档 | `.cnote/index/database/` | 是 | 用于跨设备恢复索引数据库 |
| 文件索引和 metadata 热缓存 | `cnote-device-cache` IndexedDB | 否 | 两个独立 Map，按 `vault.cacheKey` namespace 隔离，格式无效时整体重建 |
| 同步配置、Token 和密码 | IndexedDB 的 `device-sync-config` | 否 | 只属于当前浏览器，禁止写入 `.cnote` |
| 远程文件目录快照 | IndexedDB 的 `device-sync-catalog` | 否 | 用于 revision 判断和冲突保护 |
| 最近本地目录句柄和上次 Vault | `cnote` IndexedDB | 否 | 用于启动恢复和 Gate 历史列表 |
| 设备显示/扫描偏好 | `localStorage` | 否 | 不应改变 Vault 在其他设备的行为 |

`VaultConfigStore` 在内存中提供同步的 `StorageLike` 快照，底层异步写回 `.cnote/*.json`。需要跟随 Vault 的新配置应接入它；凭据、权限句柄和纯设备偏好不得接入它。

## Workspace 与 View

Workspace 的数据模型位于 `src/workspace/model.ts`，以 `SplitNode -> TabsNode -> LeafNode` 表示布局。`Workspace` 负责改变模型和分发事件，`mountWorkspace()` 负责 DOM 渲染与交互，`WorkspaceLeaf` 是 View 可使用的受限运行时桥。

新增内容展示通常应当：

1. 实现 `View`、`ItemView` 或 `FileView` 子类。
2. 在插件 `onload()` 中使用 `registerView()` 注册 View factory。
3. 文件类型还需通过 `registerFileViewType()` 建立扩展名到 View type 的映射。
4. 通过 `Workspace.openFile()`、`createLeaf()` 或插件 API 打开，不直接修改布局 DOM。
5. 在 View 卸载时释放编辑器实例、事件监听和其他资源。

Workspace 的持久状态只保存可序列化布局和 View state；临时 DOM、编辑器实例、导航栈等运行时对象不能写入配置。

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

插件分为两组：

- 核心插件：每次启动无条件加载，不在设置页显示且不可禁用。
- 可选插件：由 `.cnote/community-plugins.json` 保存启停状态，默认行为由 `manifest.defaultEnabled` 决定。

如果插件需要跨设备数据，使用 `loadData/saveData`；如果数据包含 Token、密码、目录句柄或只对本设备有效，应建立按 `vault.cacheKey` 隔离的设备存储。

## 同步插件现状

同步能力位于 `src/plugins/core/sync/`，目前只在 `OpfsVault` Session 中加载。未配置同步时，OPFS Vault 仍然完全离线可用。

当前同步模型是安全优先的单向拉取：

1. WebDAV 或 GitHub provider 获取远程完整文件列表。
2. 校验路径、重复项、revision 和文件大小。
3. 优先下载 `.cnote` 配置与索引归档，再下载普通文件，最后处理数据库 `HEAD.json`。
4. 使用设备侧 catalog 比较远程 revision 和上次下载后的本地文件身份。
5. 远程未变化则跳过；本地与远程同时变化或首次遇到同名本地文件时保留本地文件并报告冲突。
6. 下载结束后导入数据库归档并重建 VaultIndex。

当前明确不做：上传、删除本地独有文件、根据远程缺失删除文件、自动解决内容冲突。扩展同步协议时应实现 `RemoteFileProvider`，同步服务仍只能通过 `Vault` 写文件，且凭据必须保留在设备侧。

## 目录结构

```text
src/
├── main.ts                 # 浏览器入口与 Vault Session 切换
├── App.ts                  # 单 Vault Session 组合根
├── vaultGate.ts            # Vault 选择和历史记录 UI
├── vault/                  # Vault 抽象、配置、适配器、结构索引
├── metadata/               # Markdown metadata 与链接索引
├── workspace/              # 布局模型、运行时、渲染和交互
├── components/             # View 与通用 UI 基类
├── plugins/                # 插件框架和内置插件
├── settings/               # 设置注册、控件和持久化策略
├── lib/db/                 # 通用 MapDatabase、IndexedDB driver 与增量归档引擎
├── vault/archive/          # Vault/.cnote 归档文档存储适配器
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
- 不要把 IndexedDB 缓存当成唯一数据源。缓存可以清除，文件和 `.cnote` 归档必须能够恢复运行状态。
- `lib/db` 只能处理通用 Map 和归档文档，不能依赖 `VaultIndex`、`MetadataCache` 等业务类型；格式校验器在 App 组合点注入。
- 修改归档 HEAD 时必须同时维护 `headHash/tipHash/checkpointHash/generation` 基线；仅比较 checkpoint 无法区分共享 checkpoint 的不同 delta 链。
- 不要把 Token、密码、授权句柄写入 `.cnote`，也不要通过同步插件上传这些数据。
- 修改文件排除规则时，必须同时覆盖缓存恢复、完整扫描和增量事件路径。
- 同步写入后要让 Vault 事件、索引、metadata 和打开的 View 收敛，不能只更新远程 catalog。
- 新增插件注册点时必须返回或登记清理函数，保证禁用插件和切换 Vault 后没有残留监听。
- 需要在 UI 出现前生效的 Vault 配置，必须在 `App.start()` 的配置初始化阶段读取。
- 修改 Session 启动顺序时，应验证冷启动、权限失效、Vault 切换、同步后重启和页面关闭刷新状态五条路径。

## 测试建议

功能修改至少覆盖对应模块测试，并执行：

```bash
pnpm build
pnpm test
```

存储与同步改动还应重点覆盖：不同 `cacheKey` 的数据隔离、OPFS 重名、目录权限变化、首次同名冲突、本地/远程同时修改、非法远程路径、`.cnote` 优先下载以及数据库归档 HEAD 发布顺序。
