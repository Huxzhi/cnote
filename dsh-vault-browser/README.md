# dsh-vault-browser

DSH 客户端插件：在侧栏提供类似 Obsidian 的 Vault 浏览器。

它通过 `dsh-vault-index` 暴露的 `/api/vault-index/*` 路由读取文件树、metadata、出链与反链，支持点击 `[[wiki]]` / Markdown 链接跳转，并带一个受 `FsVersion` 保护的文本编辑器。

## 功能

- 侧栏 **Vault** 面板与文件树；按路径、标题、标签过滤。
- 正文预览：标题、段落、列表、引用、代码块，以及可点击的 `[[双链]]`、`![[嵌入]]`、Markdown 链接和裸网址。
- 元信息侧栏：标题、路径、标签、别名、标题列表、frontmatter、大小、版本、内容哈希。
- 反链与出链列表，点击跳到来源或目标。
- 编辑/保存：保存时带读取时的 `version`；Host 通过 `ctx.fs.writeText({ replaceIfVersion })` 写入并立即刷新索引。版本冲突会拒绝覆盖。
- 新建笔记：在已存在的目录中创建 Markdown 文件。
- 文件树中的文件来自索引；`dsh-vault-index` 的 `blockedPaths` 不会出现在树、读取或写入中。

## 安装

先安装并构建 `dsh-vault-index`，再安装本包：

```sh
pnpm --dir dsh-vault-browser install

dsh plugin --profile <profile> add ./dsh-vault-index
dsh plugin --profile <profile> add ./dsh-vault-browser
```

两者都需要重启应用或在支持 HMR 的 profile 中重载。版本基线 DSH `0.2.1-rc.3`。

## 依赖关系

- 本包没有 Host 服务依赖；Host 半只保留 Loader 行，让 Client 模块附着在包根。
- 浏览器路由由 `dsh-vault-index` 注册；未安装或未配置 Vault Index 时，面板显示配置提示。
- 需要完整的 `dsh-vault-index` 0.2.0+（提供 `/api/vault-index/*` 与读写服务）。

## 边界

- 不是完整 Markdown 渲染器：表格、脚注、复杂内联语法按原始文本显示；双链、Markdown 链接、标题、列表、引用和代码块已处理。
- 不提供文件夹创建、重命名或删除；DSH `ctx.fs` 契约没有这些操作，应另设 FileManager。
- 保存使用版本守卫，非原子跨文件操作不会假装成功。
- 预览超过 200 KB 只渲染前 200 KB，编辑仍使用完整正文。

## 开发

无构建步骤，`client.js` 由 DSH Client 模块加载器直接加载。检查：

```sh
node --check client.js
node --check index.js
```
