# cnote（shell）

`cnote` 是 DSH 客户端插件的 **壳层与数据源**：

- 从 `cnote-index` 读取文件树、status、tags，注册为 Client 服务 `cnote`；
- 注册侧栏入口与 `main` 面板；
- 面板内容交给 `cnote-workspace` 渲染。

它不渲染文件树、tab、CM6 或 metadata UI。文件树由 `cnote-workspace` 从 `ctx.get('cnote')` 获取数据后渲染。

## 插件拆分

| 包 | 作用 |
| --- | --- |
| `cnote-workspace` | 工作区：文件树、多 tab、拖拽分屏、左右栏、`cnoteWorkspace` ViewRegistry |
| `cnote-cm6` | Markdown：CM6 实时编辑 + CM6 只读预览 |
| `cnote-image` | 图片查看器 |
| `cnote-pdf` | PDF 查看器 |

本包通过 `ctx.inject(['cnoteWorkspace'])` 等待工作区服务，然后注册 cnote 主面板；面板渲染 `workspace.view`，左栏渲染 `workspace.tree`。

## cnote 服务

```ts
interface CnoteSourceSnapshot {
  loading: boolean
  loaded: boolean
  status: VaultIndexStatus | null
  files: VaultFileSummary[]
  tags: string[]
  error: string | null
}
```

`ctx.get('cnote')` 提供 `subscribe` / `getSnapshot` / `refresh` / `ensureLoaded` / `resolve` / `createNote`。`cnote-workspace` 只用它读取文件树；文件内容仍由 workspace 的 tab store 管理。

## 安装

```sh
pnpm --dir cnote-workspace install && pnpm --dir cnote-workspace build
pnpm --dir cnote-cm6 install && pnpm --dir cnote-cm6 build
pnpm --dir cnote-image install && pnpm --dir cnote-image build
pnpm --dir cnote-pdf install && pnpm --dir cnote-pdf build
pnpm --dir dsh-vault-browser install && pnpm --dir dsh-vault-browser build

dsh plugin --profile <profile> add ./dsh-vault-index
dsh plugin --profile <profile> add ./dsh-vault-browser
dsh plugin --profile <profile> add ./cnote-workspace
dsh plugin --profile <profile> add ./cnote-cm6
dsh plugin --profile <profile> add ./cnote-image
dsh plugin --profile <profile> add ./cnote-pdf
```

`cnote-index` 是 Host 插件，提供索引、metadata、读写和图片/PDF 资源路由。

## 开发

```sh
pnpm build
pnpm check
```
