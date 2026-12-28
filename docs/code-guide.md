# 现有代码结构、核心状态与函数意义速查指引

[返回架构与功能开发指南](architecture.md)

本文直接记录当前代码库的模块入口、运行时对象持有的**状态含义**以及**核心函数语义**，方便开发阶段快速定位调用链与职责边界。

---

## 1. 启动主线与 `App` 组合根

### 1.1 启动与切库调用链（`src/main.ts` → `src/vaultGate.ts` → `src/App.ts`）

1. **`bootstrap()`（`src/main.ts`）**：读取 IndexedDB 中上次打开的库类型（`getLastVaultKind()`），尝试静默重开本地授权目录（`reopenStoredVault()`）或浏览器 OPFS 库（`reopenManagedVault()`）；无记录或权限失效时调用 `showVaultGate()`。
2. **`renderVaultGate(root, onOpen)`（`src/vaultGate.ts`）**：并列渲染“本地文件”与“OPFS”入口；新建 OPFS 库时调用 `populateDemoVault()` 写入内置示例笔记，随后回调 `onOpen(vaultAdapter, kind, 'Home.md')`。
3. **`queueApp()` / `replaceApp()`（`src/main.ts`）**：串行等待旧 `activeApp?.close()` 完整落盘并卸载后，创建新 `new App(appRoot, adapter)`，通过 `registerBundledPlugins(app)`（`src/plugins/discoverPlugins.ts`）收集所有 `src/plugins/**/plugin.ts` 注册定义，最后执行 `await app.start({ condition: kind })`。
4. **`app.requestVaultSwitch()`**：触发 `'vault-switch-request'` 事件，由 `main.ts` 关闭当前 `App` 并重新渲染 `VaultGate`。

### 1.2 `App`（`src/App.ts`）核心状态

一个 `App` 实例在其整个生命周期内固定绑定唯一一个 `VaultAdapter` 和 `Vault`，切换笔记库通过销毁旧 `App`、新建 `App` 完成。

| 属性 | 类型 | 状态含义 |
| --- | --- | --- |
| `adapter` | `VaultAdapter` | 底层存储适配器实例（`FsAccessVault` 本地目录或 `OpfsVault` 浏览器存储） |
| `vault` | `Vault` | 统一文件读写门面与内存文件树（`fileMap` / `root`）持有者 |
| `config` | `VaultSettings` | 当前库共享配置快照（持久化于 `.cnote/settings.json`） |
| `deviceSettings` | `DeviceSettings` | 当前浏览器设备本地偏好（持久化于 `localStorage`，不跨设备同步） |
| `appearance` | `VaultAppearance \| null` | 当前库外观与 `.cnote/backgrounds/*` 背景图 Object URL 生命周期管理器（无 DOM 容器测试模式下为 `null`） |
| `metadataCache` | `MetadataCache` | Markdown 解析结果、双链、标签、列表/任务属性索引及增量归档服务 |
| `workspace` | `Workspace` | 左/中/右工作区布局树、标签页与 `View` 实例生命周期控制器 |
| `fileManager` | `FileManager` | 文件/目录创建、移动、重命名、删除，以及关联标签页迁移与双链改写协调器 |
| `commands` | `CommandManager` | 全局命令与捕获阶段快捷键分发注册表 |
| `settings` | `SettingsRegistry` | 插件自定义设置分类页（`SettingTab`）注册表 |
| `pluginManager` | `PluginManager \| null` | 核心插件、可选插件及 `.cnote/plugins/*` 动态插件的运行期加载与卸载管理器 |
| `dragManager` | `DragManager` | 当前 `App` 作用域内的拖拽载荷（标签页拖拽、文件树拖入编辑器等）与放置区路由器 |
| `startCondition` | `'local' \| 'opfs'` | 本次 `App` 的存储启动条件（如 `SyncPlugin` 仅在 `'opfs'` 条件下启用） |

### 1.3 `App` 核心函数意义

| 函数 | 作用与调用时机 |
| --- | --- |
| `registerPlugin(PluginClass, options?)` | **必须在 `start()` 之前调用**。向 `PluginRegistry` 登记插件类及策略（`core`、`order`、`conditions`），不立即实例化。 |
| `start(options?)` | 唯一启动流水线：初始化 `.cnote` 配置快照与外观 → 扫描 `Vault` 文件树并恢复 `MetadataCache` 归档 → 创建并绑定 `Workspace` / `FileManager` / `CommandManager` / `SettingsRegistry` → 启动文件监听与首次索引 → 加载核心与已启用插件 →（有容器时）挂载工作区 DOM、绑定页面关闭保存与周期维护定时器。 |
| `close()` | 唯一关闭入口（幂等复用同一 Promise）：先调用所有 `EditableFileView.prepareClose()` 确保未保存内容落盘且无冲突 → 并行刷新 `Workspace` 布局、`MetadataCache` 归档与 `.cnote` 配置 → 逆序卸载全部插件与底层服务。 |
| `updateConfig(patch)` | 更新随库保存的 `VaultSettings`：自动规范化忽略目录、排除规则与缓存路径，写回 `.cnote/settings.json`，并按需触发高亮刷新事件或重扫索引。 |
| `updateDeviceSettings(patch)` | 更新当前浏览器的 `DeviceSettings`（`localStorage`）。修改 `interfaceFont` 或 `textFont` 时立即应用界面或正文字体，修改 `backgroundFileScanning` 时联动 `Vault` 与后台维护定时器。存储不可用时仍应用内存设置，连续保存失败只提醒一次。 |
| `registerPluginApi(id, api)` / `getPluginApi(id)` | 注册或读取跨插件公开服务（如 `'markdown-editor'`、`'file-explorer'`、`'search'`、`'templates'`、`'daily-notes'`），变动时广播 `'plugin-api-change'`。 |
| `readPluginData(id)` / `writePluginData(id, data)` | 通过 `VaultConfigStore` 读写 `.cnote/plugins/<id>/data.json`。 |
| `requestVaultSwitch()` | 向入口层发出切库请求，由 `main.ts` 安全关闭当前 `App` 后回到选库界面。 |

---

## 2. 工作区与界面切换（`src/workspace/`）

所有 UI 视图的切换、分屏、侧栏折叠与文件打开全部通过 `app.workspace` 完成。

### 2.1 持久化布局模型 vs 运行时状态

- **持久化纯数据模型（`src/workspace/model.ts`）**：可完整 JSON 序列化存入 `.cnote/workspace.json`。
  - `RootState`：`{ workspaces: Record<name, StoredWorkspace>, active: string }`，支持命名多工作区切换。
  - `StoredWorkspace`：包含 `left`、`main`、`right` 三个 `RegionState`（各自持有 `root: PaneNode`、`width`、`collapsed`）、`ribbon.hiddenItems` 和 `mtime`。
  - `PaneNode`：由 `SplitNode`（`direction: 'horizontal' | 'vertical'`、`children`、`sizes`）与 `TabsNode`（`children: LeafNode[]`、`activeId`）递归组成；每个区域至少保留一个 `LeafNode`（清空时回退为 `type: 'placeholder'`）。
  - `LeafNode`：`{ id, type: 'leaf', view: { type, title, state }, pinned? }`。
- **运行时状态（`src/workspace/workspace.ts`）**：仅存在于内存，不进 JSON。
  - `factories` / `viewIcons`：`viewType → (leaf) => View` 工厂与标签图标表。
  - `fileViewTypes`：`文件扩展名 → viewType` 映射表（匹配时优先取最长复合扩展名，如 `excalidraw.md` 优先于 `md`）。
  - `leaves`：`leafId → WorkspaceLeaf` 运行时桥接对象表。
  - `activeLeafId`：全局最近获得焦点的唯一活动 `Leaf` ID。
  - `activeViewIds`：各分屏及侧栏当前处于前台可见状态的 `Leaf` ID 集合（用于触发 `View.onActivate` / `onDeactivate`）。
  - `lastActiveTabs`：记录 `left` / `main` / `right` 各自最近操作的 `TabsNode` ID，新建标签时落入该组。
  - `viewLastFocused`：`leafId → 单调序号`，供 `openFile()` 在多个可见同类型标签页之间挑选最近聚焦的一页复用。
  - `statusText`：`{ left, save, right }` 状态栏临时文本。

### 2.2 `Workspace` 核心函数意义

| 分类 | 函数 | 语义说明 |
| --- | --- | --- |
| **注册表** | `registerView(type, factory, icon?)` | 注册视图工厂与图标；若布局中已有该类型占位页，触发非持久化重绘。 |
| | `unregisterView(type)` | 销毁该类型全部运行中 `View` 实例（未保存文件会先异步 `prepareClose`），对应 `Leaf` 退回占位显示。 |
| | `registerFileViewType(ext, viewType)` | 绑定扩展名到视图类型，返回注销函数；未匹配到的文件默认按 `'markdown'` 打开。 |
| | `createFileView(path, requestLayout)` | 为 Markdown `![[path]]` 嵌入创建**不进入布局树**的临时只读 `FileView`（注入 `{ path, mode: 'view', embedded: true }`）。 |
| **打开与导航** | `openFile(path, target?)` | **打开文件的唯一推荐入口**。若任意标签已打开同一 `path` 则直接聚焦去重；`target=false` 时在当前可见分屏/展开侧栏中优先复用同类型、未固定且已保存的可导航 `Leaf`（或可见空白占位页），否则新建标签；也支持传入 `'tab'`、`'split'`、`WorkspaceLeaf` 或 `CreateLeafTarget`。成功后触发 `'file-open'`。 |
| | `openView(type, title, state?)` | **打开单例功能面板的统一入口**（如日历、任务汇总、项目、全局双链）：已存在同 `type` 标签则直接激活，否则在主区新建标签。 |
| | `ensureSidebarLeaf(region, options)` | **侧栏常驻辅助面板挂载入口**（文件树、搜索、双链、标签、最近文件）：已存在则直接返回；目标侧栏仅剩初始占位页时就地替换；已有其他面板时追加到后台标签，**不抢走主编辑区焦点或当前可见侧栏页**。 |
| | `getLeaf(newLeaf?)` | 获取可写入的运行时 `WorkspaceLeaf`：`false` 尝试复用未固定且干净的 `activeLeaf`，`true`/`'tab'` 新建标签，`'split'` 向右分屏。 |
| | `createLeaf(options, target?)` | 在指定区域、标签组或分屏边缘插入新 `LeafNode`，并将其设为全局活动 `Leaf`。 |
| **焦点与标签控制** | `setActiveLeaf(leafId)` | 激活目标标签页、自动展开所在折叠侧栏、更新全局 `activeLeaf` 并按需触发 `'active-leaf-change'`。 |
| | `revealLeaf(leafId)` | 切换到目标标签并展开所在侧栏、确保 `View` 已实例化，但**不改变全局 `activeLeaf`**（用于“在文件树中定位当前文件”等辅助联动）。 |
| | `closeLeaf(leafId)` | 关闭标签并销毁 `View`（若存在未保存修改则先异步 `prepareClose`；区域仅剩最后一页时保持不空）。 |
| | `moveLeaf(leafId, targetTabsId, index)` | 同组内重排标签或跨组/跨区域移动标签；源区域被搬空时自动留下空白占位标签。 |
| | `splitLeaf(leafId, targetTabsId, edge)` / `splitLeafAtSelf(leafId, edge)` | 将标签抽出并在目标组 `top`/`bottom`/`left`/`right` 创建分屏。 |
| | `canPreviewLeaf(leafId)` / `isLeafPreview(leafId)` / `setLeafPreview(leafId, preview)` | 控制可编辑文件标签页在 `'edit'` 与 `'view'`（预览模式）间切换；进入预览前先保存当前编辑内容，并复用同一 `View` 实例调用 `setState()`。 |
| **状态与持久化** | `updateLeafView(leafId, patch)` | 外部更新 `Leaf` 的 `type` / `title` / `state`：若 `type` 改变则销毁旧 `View` 实例；若同 `type` 且含 `state` 则同步调用 `view.setState()` 并触发局部布局刷新。 |
| | `setLeafViewState(leafId, state)` | **仅供 `View` 自身内部写回状态使用**（经 `leaf.setViewData(state)` 调用）：只更新持久化树并防抖存盘，**不回灌 `view.setState()` 也不触发 `layout-change`**。 |
| | `save()` | 立即向所有已实例化 `View` 抓取 `getState()` 快照，若有变更则立刻调用存储 `flush()` 落盘。 |
| | `toggleSidebar(kind)` / `setSidebarWidth(kind, width)` | 折叠/展开左右侧栏或调整宽度（拖至 `<= 160px` 自动吸附折叠并保留上次可见宽度）。 |
| | `switchWorkspace(name)` / `addWorkspace(name)` / `deleteWorkspace(name)` | 多命名工作区管理；切换前先保护性保存未落盘视图，销毁旧工作区全部 `View` 实例后挂载新布局树。 |

### 2.3 `WorkspaceLeaf`（`src/workspace/runtime.ts`）与 DOM 壳层（`src/workspace/layout.ts`）

- **`WorkspaceLeaf`** 是传给每个 `View` 构造函数的受限句柄：
  - `leaf.containerEl`：承载 `view.containerEl` 的 `<div class="workspace-leaf-content">` 节点。
  - `leaf.view`：当前挂载的 `View | null` 实例。
  - `leaf.navigate(viewState)` / `goBack()` / `goForward()`：在同一标签页内切换文件并维护最多 100 步的前进/后退历史栈。
  - `leaf.getViewState()` / `setViewState(viewState)`：读写完整 `{ type, title, state }` 描述符。
  - `leaf.getViewData()` / `setViewData(state)`：仅读写当前 `View` 自己解释的 `state` 字段（不触发工作区重排）。
  - `leaf.setActive()` / `reveal()` / `close()` / `split(edge)` / `setPinned(bool)` / `setPreview(bool)` / `openFile(path)`：委托 `Workspace` 执行对应标签操作。
- **`mountWorkspace(ws, container, dragManager)`（`src/workspace/layout.ts`）**：
  - 监听 `'layout-change'`，按 `change.parts`（`'ribbon' | 'left' | 'main' | 'right' | 'statusbar' | 'all'`）做局部 DOM 更新。
  - 通过 `reconcileChildren()` 与按 `node.id` 缓存的面板节点实现 **DOM 原位保活**：同组后台标签页的 `.workspace-leaf-content` 保持挂载在 DOM 中，仅切换 `hidden` 与 `inert` 属性，从而避免切换标签或折叠侧栏时销毁重建 CodeMirror 6 编辑器或重置 PDF `<iframe>`。

---

## 3. 视图继承链与 UI 基础设施（`src/components/`）

### 3.1 视图类层次（由浅入深）

```text
Component                 # 清理函数容器：register(dispose) / unload() 逆序释放
 └── View                 # 工作区基础视图：containerEl、生命周期钩子、可持久化 state
      └── ItemView        # 通用面板视图：增加标准内容区 contentEl，要求实现 getViewType()
           └── FileView   # 单文件绑定视图：顶部前进/后退+路径面包屑+保存/下载状态栏、外部修改监听
                └── EditableFileView  # 可编辑文件视图：默认 mode='edit'，定义 save() / isDirty() / prepareClose()
                     └── TextFileView # 文本文件基类：统一快照读取、防抖自动保存、哈希版本冲突检测与冲突处理弹窗
```

| 类 | 关键状态字段 | 核心方法 / 子类钩子意义 |
| --- | --- | --- |
| `Component` | `disposers` | `register(fn)` 登记退订/清理回调；`unload()` 逆序执行并容错隔离异常。 |
| `View` | `leaf`、`containerEl`、`navigation`（默认 `false`） | `onOpen()` / `onClose()`（实例创建与销毁）；`onActivate()` / `onDeactivate()`（标签切到前台可见与退入后台）；`getState()` / `setState(state)`（布局持久化快照读写）；`onTabMenu(menu)`（向标签右键菜单追加页面专属项）。 |
| `ItemView` | `contentEl` | 工具面板（如文件树、搜索、双链、标签、任务、项目）直接继承此类，在 `contentEl` 内自行维护 DOM。 |
| `FileView` | `file: string \| null`、`navigation = true`、`presentation: 'document' \| 'image'`、`viewState: { path?, mode, embedded, ... }` | `setState()` 自动归一化 `mode`（只读视图恒为 `'view'`）与 `embedded`，路径变化时调用 `openFile(path)`（自动处理 OPFS 仅远端文件的“正在下载中…”遮罩及 `vault.watchFile(path)` 引用计数）；子类实现 `onLoadFile(file)`，可选重写 `onUnloadFile`、`onViewStateChanged`、`onFileError`、`onExternalFileModify`（只读视图默认自动重读）。 |
| `EditableFileView` | `savingOperations` | 默认 `mode: 'edit'`；子类实现 `save()` 与 `isDirty()`；`canReplaceContent()` 在无保存中任务、无脏数据且无冲突时才返回 `true`（决定普通点击文件能否复用该标签）；`prepareClose()` 先 `await save()`，若仍 dirty 或存在冲突则抛错阻止关闭标签/切库/卸载插件。 |
| `TextFileView` | `dirty`、`baseContentHash`、`externalConflict`、`saveTimer`、`savePromise` | Markdown、`.base`、`.canvas` 共用基类。子类只需实现 `getViewData(): string` 与 `setViewData(data, clear)`；修改后调用 `requestSave()` 启动防抖自动保存（默认 1.5s，`MarkdownView` 重写为 5s 空闲并在输入法组合/弹窗/菜单打开期间暂缓）；保存时用 `baseContentHash` 做乐观锁写入，若捕获 `VaultWriteConflictError` 则保留本地草稿并在顶部展示「处理保存冲突」对比弹窗（支持另存冲突副本或确认重载磁盘版本）。 |

### 3.2 常用 UI 组件

- **`Modal`（`Modal.ts`）**：继承 `Component`，挂载 `.modal-overlay` + `.modal`，支持点击遮罩或按 `Escape` 关闭，关闭时自动调用 `onClose()` 与 `unload()`。
- **`Menu` / `MenuItem`（`Menu.ts`）**：上下文菜单与子菜单构建器（`addItem`、`addSeparator`、`setSubmenu`、`showAtMouseEvent`、`showAtPosition`），自动贴边防溢出并支持上下方向键与 `Escape`。
- **`Notice`（`Notice.ts`）**：右上角浮动提示条（支持自动定时消失或常驻进度更新，如 `IndexingNotice.ts` 在索引耗时超过 600ms 时展示待办进度）。
- **`openCommandPalette(root, commands)`（`CommandPalette.ts`）**：`Mod+P` 命令面板，按名称与命令 ID 实时过滤当前可用命令。

---

## 4. 存储、配置与文件协调（`src/vault/` & `src/fileManager.ts`）

### 4.1 `VaultAdapter`（`src/vault/adapters/`）与 `Vault`（`src/vault/vault.ts`）

业务代码与插件**只访问 `Vault`，不直接区分本地目录与 OPFS**。

- **底层 `VaultAdapter`**：
  - `local.ts`（`FsAccessVault`）：封装浏览器 File System Access API，支持 `FileSystemObserver` 原生目录监听（`observer.ts`）与交换文件安全写入（`fileSystemWrite.ts`，自动过滤 `.crswap`）。
  - `opfs.ts`（`OpfsVault`）：管理 `navigator.storage.getDirectory()/cnote-vaults/<name>`，结合 IndexedDB（`opfsState.ts`）记录操作恢复意图、待同步本地修改队列（`pending-file-changes` / `pending-archive-changes`）与远程文件目录快照（`remote-file-catalogs`），使未下载的远端文件也能以 `availability: 'remote'` 出现在同一棵文件树中，调用 `read` / `readBinary` 时才按需下载。
- **`Vault` 核心状态**：
  - `fileMap: Map<string, VaultNode>`：当前库内所有可见文件与文件夹节点的唯一规范表（排除 `.cnote` 及 `fileExcludePatterns` 匹配项）。
  - `root: VaultRootNode`：根目录节点（`path === ''`，`vault.root === vault.fileMap.get('')`），所有节点的 `parent` 与文件夹的 `children` 直接指向 `fileMap` 中同一对象引用。
  - `treeQueue`：串行化文件树全量扫描与单文件 `stat` 更新的内部队列。
- **`Vault` 核心函数意义**：
  - `initialize()`：订阅底层 `adapter` 的 `create` / `modify` / `delete` / `rename` / `rescan` 事件并执行首次 `rebuild()` 构建文件树。
  - `rebuild()`：合并并发请求，扫描存储并与当前 `fileMap` 比对，仅在目录结构或文件 `stat` 确实变化时分别派发 `'structure-change'`、`'entry-change'`，最后派发 `'resolved'`。
  - `refreshFileTree()`：若底层适配器绑定了远程源则先拉取最新远程目录清单，再 `rebuild()` 本地逻辑树。
  - `getEntry(path)` / `getChildren(path)` / `getFiles()` / `getMarkdownFiles()` / `getFolders()`：基于内存 `fileMap` 的零 I/O 同步查询。
  - `isFileDownloaded(path)`：判断文件是否已在本地物化（非 `availability: 'remote'`）。
  - `read(path)` / `readBinary(path)`：读取文本或二进制正文。
  - `readTextSnapshot(path)`：一次读取文本并计算 SHA-256，返回 `{ content, contentHash }` 作为编辑器与重命名改写的版本基线。
  - `write(path, content, options?)` / `writeText(path, content, options?)`：按 `cacheKey + path` 加写锁（优先使用 Web Locks 跨标签页互斥）；传入 `options.expectedContentHash` 时先核对磁盘当前哈希，不一致则抛出 `VaultWriteConflictError` 绝不静默覆盖；成功后仅局部刷新该文件的 `stat` 而不重建整棵树。`writeText` 额外返回写入后的新 `contentHash`。
  - `mkdir(path)` / `rename(oldPath, newPath)` / `remove(path)`：执行目录/文件变更，其中 `rename` 维护 2 秒回声保护窗口（`renameGuards`），防止底层文件系统观察器把应用主动发起的重命名重复拆报成 `delete + create`。
  - `whenReady()` / `whenSettled()`：等待当前（或等待期间持续新增的）文件树更新队列排空。

### 4.2 `VaultConfigStore`（`src/vault/config.ts`）

- **状态**：`snapshot: Map<name, rawJson>` 与 `dirty: Set<name>`。
- **意义**：在 `initialize()` 时预先创建 `.cnote` 与 `.cnote/plugins`，并将 `workspace.json`、`appearance.json`、`community-plugins.json`、`settings.json` 读入内存，向上层提供同步的 `StorageLike` 接口（`getItem('cnote:<name>')` / `setItem('cnote:<name>', value)`），底层以 300ms 防抖美化写回 `.cnote/<name>.json`；`flush()` 会循环排空写入期间新产生的脏配置直至完全一致。同时提供 `readPluginData(id)` / `writePluginData(id, data)`。

### 4.3 `FileManager`（`src/fileManager.ts`）

- **职责**：所有需要同步打开标签页路径与重写双链引用的用户级文件操作入口（不要直接调 `vault.rename` 重命名笔记，否则不会自动更新其他笔记里的 `[[双链]]`）。
- **核心函数**：
  - `createFile(path, content?)` / `createFolder(path)` / `removeEntry(entry)`：通过 `Vault` 创建或删除条目（删除事件会自动关闭关联 `Leaf`，若为某区域最后一页则重置为空白占位页）。
  - `moveEntry(source, targetDir)`：校验合法移动目标（禁止把文件夹移入自身或同目录）后委托 `renameEntry`。
  - `renameEntry(source, nextPath)`：
    1. 若关闭了自动更新双链且存在入链，弹窗询问用户本次是否更新链接；
    2. 先自动保存所有已打开且有脏数据的编辑器草稿，等待 `MetadataCache.whenSettled()`；
    3. 基于重命名后的全库路径集合构造 `createWikiLinkFormatter`（按 `short` / `relative` / `absolute` 设置计算新目标，并同时修正被移动笔记自身的相对路径出链）；
    4. 开启 `pendingRenameDeletes` 保护后执行 `vault.rename()`（`Vault` 的 `'rename'` 事件驱动 `renameOpenLeaves` 就地更新已打开标签页的路径和标题）；
    5. 逐个带 `expectedContentHash` 写回引用文件，若有并发编辑冲突则保留原文件并明确列出未更新文件清单。

---

## 5. Markdown 共享解析与 `MetadataCache` 索引（`src/lib/cm6/` & `src/metadata/`）

### 5.1 共享无 DOM 解析层（`src/lib/cm6/`）

编辑器与后台索引（含 Web Worker）共用同一套基于 Lezer / CM6 `EditorState` 的语法解析，不依赖浏览器 DOM：

- `wikiLinkParser.ts` / `highlightParser.ts` / `mathParser.ts` / `callout.ts`：扩展 Markdown 语法树节点（`WikiLink`、`WikiEmbed`、`Highlight`、行内/块级公式、Callout）。
- `frontmatterState.ts` / `headingsField.ts` / `outLinksField.ts` / `inlineTagsField.ts` / `listsField.ts`：CM6 `StateField`，随文档事务增量维护 frontmatter 区间、标题层级、出链、行内 `#tag` 及列表/子弹日记任务（含 `[key:: value]` 内联属性字段）。
- `parseMetadataMarkdown.ts`：`parseFromState(editorState)` 直接从活动编辑器提取结构化数据；`createMarkdownParser()` 复用单个 `EditorState` 供后台批量解析；`parseMarkdown(text)` 供单次独立调用。

### 5.2 `MetadataCache`（`src/metadata/metadataCache.ts`）核心状态

对外只暴露干净的 `path → CachedMetadata` 与聚合查询，内部的 SHA-256 内容寻址与增量归档完全封装：

| 内部状态 | 含义 |
| --- | --- |
| `initialized`（公开只读） | **首次全库扫描及双链解析完成后变为 `true`**（后续增量更新保持 `true`，关闭时置回 `false`）；所有消费索引的视图在 `false` 时应展示“正在初始化索引…”。 |
| `files` | `path → InternalCachedFile`（记录 `mtime`、`size`、`sourceRevision`、内部 `contentHash`）。 |
| `contents` | `contentHash → StoredContentMetadata`：相同正文的笔记共享同一份解析结果，重命名文件或仅 `mtime` 变动而哈希未变时零重解析。 |
| `pathMetadata` | `path → CachedMetadata`（公开的 `frontmatter`、`aliases`、`links`、`tags`、`tagReferences`、`lists`）。 |
| `byStem` / `byName` / `byAlias` | 规范化名称/别名 → `Set<path>` 倒排表，支撑 `resolveLink()` 短链与别名解析。 |
| `outgoing` / `resolvedLinks` / `unresolvedLinks` / `backlinks` | 已解析出链、未解析（缺失或重名歧义）出链，以及 `targetPath → Map<sourcePath, WikiLinkInfo[]>` 反向链接上下文表。 |
| `linkSources` / `dirtyLinkSources` | 引用名依赖图与待重算来源文件去重队列（单文件改名/增删别名时，只重算提及该名称的来源文件，分批让出主线程）。 |
| `tagIndex` / `propertyIndex` / `frontmatterSuggestions` | 全库层级标签集合、列表内联字段 `key → value → Set<contentHash>` 倒排索引、以及 frontmatter 已有字段名/字段值补全池。 |
| `archiveBase` / `changeLog` / `deltaId` | `.cnote/metadataCache`（或自定义路径）下的 `HEAD.json + checkpoints/<hash>.json + deltas/<runtime-uuid>.json` 增量归档状态。 |

### 5.3 `MetadataCache` 核心函数意义

| 函数 | 语义说明 |
| --- | --- |
| `MetadataCache.create(vault, options?)` | 静态异步工厂：创建实例、订阅 `Vault` 事件，并自动从归档目录恢复本地 `checkpoint + deltas`（损坏时自动清理并标记下次冷重建走 Worker）。 |
| `getIndexingStatus()` | 可在 `initialized === false` 前安全调用，返回 `{ initialized, phase, remainingScanFiles, pendingUpdates, pendingLinkSources }` 快照供进度提示使用。 |
| `whenReady()` | 仅等待**首次全量初始化完成**（不会主动发起扫描，也不等待后续增量修改）。 |
| `whenSettled()` | 等待 `Vault` 队列、`MetadataCache` 更新队列、前台编辑队列以及分批双链解析队列**全部稳定**。**禁止在索引回调内部调用以免自锁**。 |
| `get(path)` / `has(path)` / `entries()` / `values()` | 读取单篇或全库已索引 Markdown 的 `CachedMetadata`。 |
| `getFile(path)` / `getFiles()` | 读取库内所有可见文件（含非 Markdown 附件与仅远端占位文件）的 `CachedFile` 基本信息（`path`、`name`、`stem`、`extension`、`mtime`、`size`）。 |
| `resolveLink(target, sourcePath?)` | 按“相对路径/库根精确路径 → 唯一文件名/stem → 唯一 alias”顺序解析 WikiLink，返回 `{ kind: 'resolved', path, via }`、`{ kind: 'ambiguous', candidates }` 或 `{ kind: 'missing' }`。**务必传入 `sourcePath` 以正确解析 `./` 与 `../` 相对双链**。 |
| `getBacklinksForFile(path)` / `getOutgoingLinks(path)` | 查询指向目标文件的反向链接（含前后行源码上下文）或某篇笔记的 `resolved` / `unresolved` 出链。 |
| `getTags()` / `getPropertyKeys()` / `getPropertyValues(key)` / `getPropertyPaths(key, val)` / `getFrontmatterKeys()` / `getFrontmatterValues(key)` | 标签树、任务/Base 属性筛选与编辑器自动补全的聚合查询接口。 |
| `writeEditorFile(path, content, snapshot, expectedContentHash?)` | **Markdown 编辑器保存专用通道**：先把编辑器当前 `EditorState` 已解析好的快照登记到 `preparedEditorMetadata`，再调用 `vault.writeText()`，从而在收到 `modify` 事件时直接复用解析结果，避免保存后对刚编辑的文本二次解析。 |
| `acceptFileContent(path, content, contentHash)` | 编辑器打开文件读取正文后后台异步调用：若缓存中该文件的哈希过期，直接用现成正文修正索引，不二次读盘。 |
| `refreshFile(path)` | 单文件高优先级前台校验（切换活动标签页或关闭后台全量扫描时的维护入口）。 |
| `rebuild(options?)` | 全库对账扫描：跳过 `mtime/size/sourceRevision` 未变的文件与尚未下载的 OPFS `remote` 文件；每处理一个文件主动排空前台打开/保存任务；冷启动或同步批量更新时可启用 `MetadataWorker`（`preferWorker: true`）将纯解析移出 UI 线程。 |
| `save()` / `exportCache()` / `reload()` | `save()` 无提示增量导出当前运行期 Delta（累积过多时自动合并生成新 Checkpoint）；`exportCache()` 供用户点击导出并通过 `'export-status'` 事件发送通知；`reload()` 供同步插件拉取远端新归档后重装内存索引。 |

---

## 6. 插件体系、编辑器扩展、命令与设置

### 6.1 插件注册与运行期管理（`src/plugins/`）

1. **发现与静态注册（`discoverPlugins.ts` + `pluginRegistry.ts`）**：
   - 每个内置插件目录下的 `plugin.ts` 默认导出 `(app: App) => app.registerPlugin(MyPlugin, { core?, order?, conditions? })`。
   - `PluginRegistry.forCondition(startCondition)` 按 `order` 升序（同序按 `id`）筛选并拆出 `corePlugins`（无条件启用、设置列表不可停用）与可选 `plugins`。
2. **`Plugin` 基类（`plugins.ts`）**：
   - 继承 `Component`，内置 `AbortController`（`this.signal`，卸载时自动 `abort()`；卸载后迟到调用 `this.register(dispose)` 会立即执行清理）。
   - **内置插件直接通过 `this.app` 访问核心服务，并使用基类托管生命周期的注册方法**：
     - `registerView(type, factory, icon?)` / `registerFileViewType(ext, viewType)`
     - `addCommand(cmd)`（自动加 `<plugin-id>:` 前缀） / `addRibbonIcon(action)` / `addSettingTab(tab)`
     - `registerApi(api)`（向 `App` 暴露本插件服务）
     - `registerEditorExtension(id, factory, options?)` / `registerEditorContextMenuCommand(cmd)`（通过核心 `'markdown-editor'` 插件公开的 `MarkdownEditorApi` 动态装卸 CM6 扩展与右键菜单项）
     - `loadData()` / `saveData(data)`（读写 `.cnote/plugins/<id>/data.json`）
3. **`PluginManager`（`plugins.ts`）**：
   - `loadInitial()`：先按顺序加载全部 `corePlugins`，再按 `.cnote/community-plugins.json` 存储状态（未记录时看 `manifest.defaultEnabled ?? true`）加载可选插件。
   - `enable(id)` / `disable(id)` / `disposeAll()`：自动校验 `dependencies` / `optionalDependencies` 版本与循环依赖、递归先启动必需依赖、阻止停用仍被依赖的插件；停用或全量卸载前先调用所有 `EditableFileView.prepareClose()` 保护未保存草稿，卸载按激活逆序执行。
4. **外部动态插件（`runtimeLoader.ts` + `context.ts` + `sdk.ts`）**：
   - 扫描 `.cnote/plugins/<id>/` 下的 `manifest.json`、单文件 ESM `main.js` 和可选 `styles.css`。
   - 采用按“库 `cacheKey` + 插件 ID + 包内容哈希”绑定的本机 `localStorage` 信任机制（`approveExternal` / `revokeExternal`）；启用时执行 `module.default.activate(this.context)`，通过冻结的 `PluginContext` 检查权限（`metadata.read`、`vault.read/write/delete`、`ui.views/commands`、`editor.extension`、`network.fetch`、`clipboard.write`）与 `vaultPaths` 路径范围，并通过 `ctx.sdk.cm6` 共享宿主 CodeMirror 6 实例。

### 6.2 Markdown 编辑器（`src/plugins/core/editor/`）

- **`MarkdownEditorPlugin`（`markdownEditor.ts`）**：注册 `'markdown'` 视图、`.md` 文件类型、`'markdown-editor'` 跨插件扩展 API，以及标签右键菜单中的底部双链/同标签面板开关。
- **`MarkdownView`（`editorView.ts`）**：继承 `TextFileView`，内部持有单个 `EditorView`（`this.cm`）。同一标签切换不同 `.md` 文件时保留 `EditorView` DOM，仅替换 `EditorState`（重置撤销历史与滚动位置）；切换 `'edit'` / `'view'` 模式或动态增删插件扩展时通过 CM6 `Compartment` 热更新扩展；底部关联页面（`relatedPages.ts`）采用视口接近惰性渲染，不阻塞正文首屏。
- **`src/plugins/core/editor/cm6/`**：存放所有仅与编辑器交互和视觉呈现相关的 CM6 扩展（`livePreviewExtension.ts` 实时标记隐藏与点击跳转、`embedExtension.ts` `![[]]` 嵌套预览、`tableEditorExtension.ts` 可视化表格、`calloutExtension.ts`、`mathExtension.ts`、`frontmatterField.ts` 属性表、`editorCompletion.ts` 统一自动补全、`markdownShortcuts.ts` 列表续行与快捷键、`textHighlight.ts`、`coloredEmphasis.ts`、`chineseBrackets.ts`、`pasteLinkTitle.ts`、`webLinkExtension.ts` 等）。

### 6.3 命令、设置、外观与拖拽

- **`CommandManager`（`src/commands.ts`）**：在 `document` 捕获阶段监听 `keydown`，按后注册优先逆序匹配 `matchesHotkey`；`Command` 支持简单 `callback` 或带上下文可用性判断的 `checkCallback(checking)`。
- **`SettingsModal` / `SettingsRegistry`（`src/settings/`）**：`openSettingsModal(root, app, manager, appearanceStore)` 打开设置弹窗，内置“外观 / 编辑 / 文件 / 快捷键 / 插件”五栏，并动态渲染各插件通过 `addSettingTab` 注册的 `PluginSettingTab`。表单控件统一复用 `controls.ts` 中的 `Setting`、`PathInputComponent`（带 Vault 路径补全）等组件。
- **`VaultAppearance`（`src/settings/vaultAppearance.ts`）与 `theme.ts` / `themeExtension.ts`**：采用“7 套内置基础主题 + CSS 变量增量覆盖包（`*.cnote-theme.json`）+ `.cnote/backgrounds/*` 背景图”三层模型；`VaultAppearance` 负责将导入图片写入 `.cnote/backgrounds/` 并管理 `URL.createObjectURL` / `revokeObjectURL` 释放。
- **`DragManager`（`src/drag/DragManager.ts`）**：统一路由应用内拖拽会话（`setPayload` / `register(el, dropZone)`），按事件 `composedPath()` 由最内层接受该载荷类型的 `DropZone` 处理预览框与 `drop` 动作（如标签栏拖出触发分屏，文件树拖入 CM6 插入双链而不误触分屏）。

---

## 7. 常见开发任务速查表

| 开发需求 | 直接查看 / 调用的位置 |
| --- | --- |
| 打开一篇文件或跳转到某篇笔记 | `app.workspace.openFile(path, target?)`（`src/workspace/workspace.ts`） |
| 打开或聚焦单例功能视图（如统计页、图谱） | `app.workspace.openView(type, title, state?)`（`src/workspace/workspace.ts`） |
| 在左/右侧栏挂载常驻工具面板 | `app.workspace.ensureSidebarLeaf('left' \| 'right', { type, title, state? })` |
| 代码内重命名/移动文件并同步更新双链和标签页 | `app.fileManager.renameEntry(entry, nextPath)` / `moveEntry(entry, targetDir)`（`src/fileManager.ts`） |
| 读取/改写笔记正文并防止覆盖外部并发修改 | `const snap = await app.vault.readTextSnapshot(path)` → `await app.vault.writeText(path, next, { expectedContentHash: snap.contentHash })` |
| 查询双链、标签、frontmatter 或任务内联属性 | 先检查 `app.metadataCache.initialized`，订阅 `app.metadataCache.on('resolved', refresh)`，再调 `get()` / `resolveLink(target, sourcePath)` / `getBacklinksForFile()` / `getTags()` |
| 新增一个内置功能插件 | 新建 `src/plugins/<name>/plugin.ts` 调用 `app.registerPlugin(MyPlugin, { order })`，继承 `Plugin` 在 `onload()` 中注册视图/命令/扩展 |
| 新增随库共享的全局设置项 | 在 `src/settings/vaultSettings.ts` 增加字段默认值与校验 → `SettingsModal`（`src/settings/modal.ts`）添加控件并调 `app.updateConfig({ ... })` → 消费处直接读 `app.config.<field>` |
| 新增仅本机生效的浏览器偏好 | 在 `src/settings/deviceSettings.ts` 增加字段 → 调 `app.updateDeviceSettings({ ... })` → 消费处直接读 `app.deviceSettings.<field>` |
| 新增 Markdown 语法数据提取或编辑器视觉效果 | 纯语法与字段提取放 `src/lib/cm6/`（无 DOM）；视觉 Decoration / Widget 与交互放 `src/plugins/core/editor/cm6/` 或通过 `registerEditorExtension()` 动态接入 |
