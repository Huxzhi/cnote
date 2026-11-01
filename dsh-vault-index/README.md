# cnote-index

DeepSeek Harness Host 插件：把一个 cnote 库目录当作真相源，扫描 Markdown 与附件，解析 frontmatter、标题、别名、标签和出链，建立双链/反链索引，并通过 Cordis 服务 `ctx.vaultIndex` 和 `vault-index/*` 事件提供给其他 Host 插件。插件包名是 `cnote-index`，源码目录沿用 `dsh-vault-index/`。

这是 [Vault Index 插件设计](../../docs/vault-index-plugin-design.md) 的实现，并增加了路径屏蔽、受版本保护的文本读写与供客户端使用的 `/api/vault-index/*` 路由。客户端包 [cnote](../dsh-vault-browser/README.md) 使用这些能力提供侧栏 cnote 面板。

## 能力

- 递归扫描 Vault，支持排除规则、屏蔽路径、`maxFiles` 上限和符号链接逃逸检查。
- `blockedPaths` 命中后索引、读取、写入全部拒绝；`exclude` 只影响索引。
- `readFile` / `writeFile`：文本读取与带 `FsVersion` 守卫的写入；新文件需显式 `create: true`。
- 同源 HTTP 路由 `/api/vault-index/{tree,file,meta,asset,write,resolve,refresh}`，供 Client 插件通过 DSH `connection` 服务调用；`asset` 以 GET 返回图片/PDF 原始字节，`meta` 返回二进制文件的索引快照。
- Markdown：frontmatter（安全 YAML）、标题、别名、标签（frontmatter + 正文 `#tag`）、`[[wiki]]`、`![[embed]]`、Markdown 链接/图片、引用式链接、自动链接。
- 其他文件：MIME、文件级 metadata；图片可读取 PNG/JPEG/GIF/WebP/BMP/ICO 头部宽高。
- 出链、反链、歧义与缺失链接；解析结果在内存中派生，不持久化。
- `ctx.storageDomain` 持久化：按 Vault 隔离的 `per-record` domain；重启复用未变化文件，损坏记录 backup-and-skip。
- 增量更新：目录 watcher + 防抖，目录数超限时整体降级轮询；也可关闭自动检测，只用 `refresh()`。
- `generation + revision`、可取消任务、串行提交、首轮 `ready` 与后续 `settled` 分离。

## 安装

在目标 DSH profile 中安装本地包：

```sh
pnpm --dir dsh-vault-index install
pnpm --dir dsh-vault-index build

dsh plugin --profile <profile> add ./dsh-vault-index
```

`package.json` 的 `dsh.bundle.patch` 会让 `dsh plugin add` 识别 `cordis.patch.yml`，在 profile 中插入 `cnote-index` 行。安装后重启应用，在侧栏 **Plugins → Installed plugins → cnote-index** 中点击该行的 **Configure**，或在 **Settings → Plugins → cnote-index** 标签页中填写 cnote 库绝对路径。

DSH `0.2.1-rc.3` 不会自动把 Host `Config` 生成设置表单；`Settings → Built-in plugins` 只提供只读清单。因此本包提供一个最小客户端半（`client.js`），在 `plugins.row.config` 注册 `cnote-index#cnote-index` 配置页，并在 `settings.plugins.tab` 注册同一表单的标签页。两处读写同一份 revisioned 配置；Host 包只有这一个配置表单，不渲染索引数据；库浏览和编辑属于独立的 **cnote** 客户端包。

构建产物输出到 `lib/`；`client.js` 是无需构建的懒加载客户端模块。`lib/types` 在构建后会把声明中的相对 `.ts` 说明符改写为 `.js`。

## 配置

所有字段都是 `volatile`，保存后无需重挂插件：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `vaultPath` | `''` | Vault 根目录绝对路径；空字符串表示未配置 |
| `exclude` | `.git`, `.obsidian`, `node_modules`, `.trash` | 不进入索引；按路径段匹配，支持 `*`、`?` |
| `blockedPaths` | 同上 + `.dsh` | 索引、读取和写入都拒绝；按路径段匹配 |
| `watchMode` | `auto` | `auto` / `directories` / `poll` / `off` |
| `debounceMs` | `300` | 目录变化合并窗口 |
| `pollIntervalMs` | `5000` | 轮询间隔 |
| `maxFiles` | `50000` | 单次扫描文件上限，超出报 `VAULT_LIMIT_EXCEEDED` |
| `maxNoteBytes` | `2097152` | 超过则只记录 stat 和错误，不读取正文 |
| `maxDirectoryWatchers` | `256` | 目录数超过上限时整体降级轮询，不做部分监听 |
| `parseImageDimensions` | `true` | 读取图片头部宽高 |

路径校验通过 `ctx.fs.lstat`、`ctx.fs.resolve` 与一次 `listDir` 可读性探测完成，不写探测文件。新路径无效时保留旧 generation 继续服务，只把错误放进 `status.configError` 并发送 `vault-index/config-changed`。

## 消费

```ts
import type { Context } from '@deepseek-ai/cordis'
import type {} from 'dsh-vault-index'

export const name = 'backlink-panel'
export const inject = ['vaultIndex']

export function apply(ctx: Context): void {
  const index = ctx.vaultIndex

  const refresh = (): void => {
    if (!index.status.ready) return
    const backlinks = index.getBacklinks(currentPath)
    render(backlinks)
  }

  if (index.status.ready) refresh()
  ctx.on('vault-index/ready', refresh)
  ctx.on('vault-index/changed', (batch) => {
    if (batch.upserts.includes(currentPath) || batch.removals.includes(currentPath)) {
      refresh()
    }
  })
  ctx.on('vault-index/resolved', (batch) => {
    if (batch.targets.includes(currentPath)) refresh()
  })
}
```

契约要点：

- `ready` 之前查询返回空页/空数组/`null`；需要数据时先 `await whenReady()` 或监听 `ready`。
- 文件 metadata 变化看 `changed`，反链/出链变化看 `resolved`。
- 事件带 `generation + revision`；丢弃 generation 不符或 revision 倒退的事件。
- 事件回调必须同步、快速、不 throw；异步刷新自行 `void refresh().catch(...)`。
- 不要在索引更新队列内部 `await whenSettled()`。

### 服务方法

| 方法 | 说明 |
| --- | --- |
| `whenReady()` | 首次完整索引（含链接解析）完成 |
| `whenSettled()` | 当前更新队列稳定；不发起扫描 |
| `listFiles(query?)` | 过滤 + 排序 + 分页；默认 200，最大 1000 |
| `getFile(path)` | 摘要 + metadata + 出链 |
| `getMetadata(path)` | 完整 metadata 快照 |
| `readFile(path)` | 正文、版本、metadata、出链与反链；屏蔽路径抛 `VAULT_PATH_BLOCKED` |
| `writeFile(path, content, options?)` | 写入文本并刷新索引；已有文件必须带 `expectedVersion`，新文件带 `create: true` |
| `getOutgoingLinks(path)` | 已解析/未解析出链 |
| `getBacklinks(path)` | 按来源分组的反链 |
| `resolveLink(target, from?, kind?)` | `resolved` / `ambiguous` / `missing`；`kind` 为 `wiki` / `markdown` / `embed` |
| `getTags()` | 排序去重标签 |
| `findByTag(tag, query?)` | 标签查询 |
| `refresh(paths?)` | 重新检查路径；省略表示重扫文件树 |

`listFiles` 的 `nextCursor` 是不透明的 `generation + revision + last path`；revision 变化后旧游标会抛 `VAULT_CURSOR_STALE`。

`writeFile` 通过 `ctx.fs.writeText` 的 `createIfAbsent` / `replaceIfVersion` 写入，不自行拼接文件系统。写入成功后立即 `refreshPath` 更新索引；写入已提交但索引刷新失败时，结果仍返回成功并带 `warning`、`indexed: false`，不会把已完成写入伪报为失败。DSH `ctx.fs` 没有 mkdir/rename/delete，因此本服务不提供删除、重命名或创建目录。

### 客户端路由

当 Host 挂载 `connection` 服务时，插件注册以下路由，供 [cnote](../dsh-vault-browser/README.md) 等同源 Client 使用：

```text
POST /api/vault-index/tree     文件列表、status、tags
POST /api/vault-index/file     { path } -> 正文 + metadata + 出链/反链
POST /api/vault-index/meta     { path } -> 文件快照（二进制附件的 metadata）
GET  /api/vault-index/asset    ?path= -> 图片/PDF 原始字节
POST /api/vault-index/write    { path, content, expectedVersion?, create? }
POST /api/vault-index/resolve  { target, from?, kind? }
POST /api/vault-index/refresh  重新扫描
```

JSON 路由返回 `{ ok: true, value }` 或 `{ ok: false, error: { code, message, path? } }`；asset 直接返回原始字节和对应 MIME，失败时返回错误 JSON。所有路由设置 `cache-control: no-store`。没有 `connection` 的 headless profile 不注册路由，Host 服务本身不受影响。

### 事件

| 事件 | 载荷 |
| --- | --- |
| `vault-index/ready` | `VaultIndexStatus` |
| `vault-index/changed` | `VaultChangeBatch` |
| `vault-index/resolved` | `VaultResolvedBatch` |
| `vault-index/error` | `VaultIndexErrorInfo` |
| `vault-index/config-changed` | `VaultConfigChange` |

## 持久化

索引缓存写入 DSH 的 storage 后端，不写 `<vault>/.cnote` 或 `<vault>/.dsh`。每个 Vault 一个 domain：

```text
vault_index_v1_<sha256(normalizedPath).slice(0, 12)>
```

> Storage 的 unit 名称规则是 `/^[a-z][a-z0-9_]*$/`，因此实现使用下划线而非设计稿中的连字符。

- `layout: 'per-record'`，一个文件一条记录。
- `invalidRecords: 'backup-and-skip'`：损坏记录备份后跳过，不阻塞整个 Vault。
- `global.revision` 跨进程递增；`generation` 每次启动/切库从 1 重新计数。
- 解析器升级时提升 `PARSER_VERSION` 会重新解析笔记；附件只更新 stat。
- 切换 Vault 不删除旧 domain；切回来可复用。旧 domain 目前不自动清理，可在 profile 的 storage 目录中手动删除对应 unit。

## 边界

- 读写通过显式 `readFile` / `writeFile`；没有删除、重命名或建目录 API，这些操作需要独立 FileManager/写服务。
- 写入必须先读取版本；缺少 `expectedVersion` 会拒绝覆盖，避免并发静默覆盖。
- `blockedPaths` 同时约束索引和文件 API；`exclude` 只约束索引。
- 单活动 Vault：一个服务实例只服务一个 Vault。
- 客户端只负责配置页；cnote 浏览界面是独立的 [cnote](../dsh-vault-browser/README.md) 包。
- 不提供全文检索或 Markdown 渲染服务；这些由浏览器客户端或独立消费者实现。
- 解析失败只影响单个文件；配置/存储错误通过 status 和 `error` 事件暴露。

## 开发

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

测试覆盖解析、链接解析/反链、路径、排除规则、图片尺寸，以及使用假文件系统和存储的 indexer/service 集成流程（首轮索引、重启复用、增量、删除、路径无效时保留旧索引、分页游标）。

### 与设计稿的已知差异

- domain 名使用 `vault_index_v1_<key>`（存储 unit 名称限制）。
- 配置入口在侧栏 Plugins 的行配置页，而不是 Settings；`0.2.1-rc.3` 没有自动生成 Host Config 表单的界面。
- 服务在只读索引之外增加了 `readFile`/`writeFile`，并新增 `blockedPaths`；设计稿的“只读”约束仍适用于默认索引路径，写操作只走显式 API。
- 客户端状态/浏览界面拆到独立包 [cnote](../dsh-vault-browser/README.md)，本包只保留配置页。
- 增量身份变化时会重新评估所有来源的出链（保证新增同名文件导致的歧义变化正确），而不是只重算 `dirtyLinkSources`；结果仍只广播真实变化。
