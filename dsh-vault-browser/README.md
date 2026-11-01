# cnote（shell）

`cnote` 是 DSH 客户端插件的 **壳层**：侧栏入口、文件树、搜索、metadata、反链/出链、双链跳转和新建笔记。

文件内容渲染与 tab/分屏由独立插件提供：

| 包 | 作用 |
| --- | --- |
| `cnote-workspace` | 工作区：多 tab、拖拽分屏、左右栏状态、`cnoteWorkspace` ViewRegistry |
| `cnote-cm6` | Markdown：CM6 实时编辑 + CM6 只读预览 |
| `cnote-image` | 图片查看器 |
| `cnote-pdf` | PDF 查看器 |

本包通过 `dsh.client.inject: ["cnote-workspace"]` 取得工作区服务，然后渲染 `ctx.get('cnoteWorkspace').view`。它不内置 CM6，也不注册具体文件视图。

## 安装

```sh
pnpm --dir cnote-workspace install && pnpm --dir cnote-workspace build
pnpm --dir cnote-cm6 install && pnpm --dir cnote-cm6 build
pnpm --dir cnote-image install && pnpm --dir cnote-image build
pnpm --dir cnote-pdf install && pnpm --dir cnote-pdf build
pnpm --dir dsh-vault-browser install && pnpm --dir dsh-vault-browser build

dsh plugin --profile <profile> add ./dsh-vault-index
dsh plugin --profile <profile> add ./cnote-workspace
dsh plugin --profile <profile> add ./cnote-cm6
dsh plugin --profile <profile> add ./cnote-image
dsh plugin --profile <profile> add ./cnote-pdf
dsh plugin --profile <profile> add ./dsh-vault-browser
```

`cnote-index` 是 Host 插件，提供索引、metadata、读写和图片/PDF 资源路由；本包依赖它。

## 边界

- 本包只提供壳层和文件导航；没有工作区服务时 cnote 面板会显示缺少 `cnote-workspace` 的提示。
- 文件内容是否可编辑、是否只读、图片/PDF 如何显示，由 view 插件决定。
- 保存仍走 `cnoteWorkspace` 的版本守卫；shell 不直接写文件。

## 开发

```sh
pnpm build
pnpm check
```
