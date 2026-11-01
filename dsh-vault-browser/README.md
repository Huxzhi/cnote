# cnote 客户端插件

DSH 客户端插件：在侧栏提供类似 Obsidian 的 **cnote** 工作区与内置 CM6 编辑器。插件包名是 `cnote`，源码目录沿用 `dsh-vault-browser/`。

它通过 `cnote-index` Host 插件暴露的 `/api/vault-index/*` 路由读取文件树、metadata、出链与反链，支持点击 `[[wiki]]` / Markdown 链接跳转。所有 cnote 面板内容（工作区、文件树、元信息、反链、编辑器）都由本包提供。

## 功能

- 侧栏 **cnote** 面板与文件树；按路径、标题、标签过滤。
- **多 tab**：每个 pane 有独立 tab bar，支持切换、关闭、拖拽排序。
- **分屏**：把 tab 拖到另一个 pane 的中心可移动；拖到 pane 的左/右/上/下边缘可创建分屏；分隔条可拖拽调整比例。
- **可隐藏/拖宽的侧栏**：左侧文件树与右侧元信息栏都可以隐藏，宽度可拖拽调整。
- **ViewRegistry**：文件由可插拔 View 渲染；内置 CM6 编辑、CM6 只读 Preview、纯文本 fallback。其他客户端插件可注册自己的 view。
- 正文默认进入**可编辑 CM6**：直接复用 cnote 的 CodeMirror 6 扩展，打开文件即可编辑（历史、快捷键、光标、`Mod-s` 保存），包含标题、列表、引用、代码块、表格、Callout、KaTeX、彩色高亮/加粗、任务列表和可点击的 `[[双链]]` / Markdown 链接。
- 元信息侧栏：标题、路径、标签、别名、标题列表、frontmatter、大小、版本、内容哈希。
- 反链与出链列表，点击跳到来源或目标。
- 编辑/保存：保存时带读取时的 `version`；Host 通过 `ctx.fs.writeText({ replaceIfVersion })` 写入并刷新索引。版本冲突会拒绝覆盖。
- 新建笔记：在已存在的目录中创建 Markdown 文件。
- 工作区布局、tab、侧栏可见性和宽度按库持久化到 `localStorage`。
- 文件树中的文件来自索引；`cnote-index` 的 `blockedPaths` 不会出现在树、读取或写入中。

## ViewRegistry

cnote 在 Client 侧注册服务 `cnoteWorkspace`。其他插件声明依赖后即可注册文件视图：

```json
{
  "dsh": {
    "client": {
      "inject": ["cnote"]
    }
  }
}
```

```ts
apply(ctx) {
  const workspace = ctx.get('cnoteWorkspace')
  const dispose = workspace.registerView({
    id: 'my-plugin.pdf',
    title: 'PDF',
    // 返回优先级；0/false 表示不匹配。cnote 选择最高分。
    match(file) {
      return file.path.endsWith('.pdf') ? 200 : 0
    },
    // React 组件。content/file 来自 cnote 文档；通过 actions 修改和保存。
    component({ file, content, actions }) {
      return <MyPdfView file={file} content={content} onChange={actions.setContent} save={actions.save} />
    },
  })
  ctx.effect(() => dispose, 'my-plugin: cnote view')
}
```

View 组件收到的 props：

```ts
interface CnoteFileViewProps {
  tabId: string
  paneId: string
  active: boolean
  file: CnoteFileContent | null
  content: string
  dirty: boolean
  saving: boolean
  error: string | null
  t: (key: string) => string
  actions: {
    setContent(value: string): void
    save(): Promise<boolean>
    close(): void
    openFile(path: string, options?: { paneId?: string; viewId?: string }): Promise<string | null>
    setView(viewId: string): void
  }
}
```

`match` 对每个文件调用；也可以用 `workspace.setTabView(tabId, viewId)` 手动切换。插件停用或 disposer 调用后，使用该 view 的 tab 自动回退到最高分的内置 view。

## 安装

先安装并构建 `cnote-index`，再安装本包：

```sh
pnpm --dir dsh-vault-browser install
pnpm --dir dsh-vault-browser build

dsh plugin --profile <profile> add ./dsh-vault-index
dsh plugin --profile <profile> add ./dsh-vault-browser
```

`pnpm build` 使用 esbuild 把 cnote 的 CM6 扩展、CodeMirror、KaTeX、Lucide 和界面源码打成单文件 `client.js`；React 保持 external，由 DSH Client 模块表提供。`client.js` 已随包提交，因此直接安装不需要在目标机器重新构建。

两者都需要重启应用或在支持 HMR 的 profile 中重载。版本基线 DSH `0.2.1-rc.3`。

## 依赖关系

- 本包没有 Host 服务依赖；Host 半只保留 Loader 行，让 Client 模块附着在包根。
- 浏览器路由由 `cnote-index` 注册；未安装或未配置 cnote-index 时，面板显示配置提示。
- 需要完整的 `cnote-index` 0.3.0+（提供 `/api/vault-index/*` 与读写服务）。

## 边界

- ViewRegistry 只负责文件内容渲染；文件树、metadata、backlinks 仍是 cnote 核心 UI。
- 同一个文件只保留一个 tab；再次打开会激活已有 tab，不会复制编辑状态。
- 拖拽分屏目前是 tab 驱动的 pane 分屏，不是独立的 Electron 原生窗口。
- `![[图片]]`、`![[笔记嵌入]]` 不渲染为嵌入内容（cnote 的 embed 扩展依赖 App/Vault/FileView），当前按双链文本显示。
- 不提供文件夹创建、重命名或删除；DSH `ctx.fs` 契约没有这些操作，应另设 FileManager。
- 保存使用版本守卫，非原子跨文件操作不会假装成功。

## 开发

`src/preview.ts` 从 cnote 源码导入共享 CM6 扩展；`src/workspace.ts` 是 tab/pane/ViewRegistry store；`src/workspace-ui.ts` 是拖拽与分屏 UI；`scripts/build-client.mjs` 负责打包：

```sh
pnpm build
pnpm check
```
