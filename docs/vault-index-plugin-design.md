# DSH Vault Index 插件软件设计指南

> 状态：设计稿 v0.1  
> 目标读者：实现该插件的工程师，以及要消费其服务的其他 DSH 插件作者  
> 基线：DSH `0.2.1-rc.3` / Cordis `~4.0.5`；接口以目标 checkout 的类型和本文“参考资料”为准  
> 参考实现：cnote 的 [Vault](../src/vault/vault.ts)、[MetadataCache](../src/metadata/metadataCache.ts) 与 [插件开发规范](plugin-development.md)
>
> 实现状态：Host 插件 **cnote-index** 位于 [`dsh-vault-index/`](../dsh-vault-index/README.md)（M0–M4，M5 的单元/集成测试与 README 已包含；客户端状态卡片未做）。实际 Storage unit 名称受 `/^[a-z][a-z0-9_]*$/` 约束，因此 domain 使用 `vault_index_v1_<key>` 而非下文的连字符形式。
>
> 配置入口修正：DSH `0.2.1-rc.3` 不会把 Host `Config` 自动投影到 Settings 表单（`Settings → Built-in plugins` 是只读清单）。cnote-index 通过 `client.js` 在侧栏 Plugins 页的 `plugins.row.config` 注册 `cnote-index#cnote-index` 配置页，并在 `settings.plugins.tab` 注册同一表单的标签页；Host 插件只有一个配置表单，不渲染数据。路径输入、目录浏览和索引选项都在该页；Host 侧仍只使用 `Config` 与 `loader/volatile-update`，没有第二套持久化。
>
> 读写与浏览扩展：cnote-index 0.4 增加了 `blockedPaths`、`readFile`/`writeFile` 和 `/api/vault-index/*` 同源路由；客户端拆成 `cnote` 壳层/数据源、`cnote-workspace`（文件树/多 tab/拖拽分屏/`cnoteWorkspace` ViewRegistry）、`cnote-cm6`（Markdown 编辑/预览）、`cnote-image`、`cnote-pdf` 五个包；面板内所有内容属于 cnote 客户端。`cnote` 壳层提供 `cnote` 文件树/status/tags 服务、metadata、出链/反链和双链跳转，文件树 UI 与文件内容由 workspace/view 插件渲染；`cnote-index` 额外提供 `/api/vault-index/asset` 资源路由和 `/meta` 快照路由，二进制文件先取 meta 再由图片/PDF view 加载。Markdown view 由 esbuild 打包 cnote 的 CodeMirror 6 编辑器扩展生成，不引入运行时 cnote 依赖。删除、重命名和建目录不在范围内，因为 `ctx.fs` 没有这些操作；写操作仍经过 `ctx.fs` 的 `createIfAbsent` / `replaceIfVersion`。

本文设计一个**只读**的 DSH Host 插件 `dsh-vault-index`：在设置页配置 Vault 根目录，扫描其中的 Markdown 和其他文件，解析并持久化 metadata，建立双链/反链索引，通过 Cordis 服务向其他 DSH 插件提供查询能力，并用事件通知索引数据变化。

它不是 cnote 的整体迁移，也不是文件管理器。它把 cnote 中真正可复用的一层——**Vault 文件语义 + metadata 解析 + 链接索引**——提炼成一个 DSH 原生的数据服务。

## 0. 摘要

| 维度 | 决策 |
| --- | --- |
| 包 | 一个 Host bundle 包 `dsh-vault-index`，service definition 与 provider 同包 |
| 对外服务 | `ctx.vaultIndex`，`inject: ['vaultIndex']` 使用 |
| 设置 | DSH 插件 Config 表单，`vaultPath` 等字段为 `volatile` |
| 文件访问 | `ctx.fs` 只读；不写 Vault，不使用 `node:fs` 绕过 provider |
| 持久化 | `ctx.storageDomain`，按 Vault 隔离的 `per-record` domain |
| 解析 | Markdown AST 深度解析；其他文件 stat + MIME/可选图片尺寸 |
| 链接 | 出链、反链、解析结果；反链派生不持久化 |
| 变化通知 | `vault-index/ready|changed|resolved|error|config-changed` |
| 并发 | `generation + revision`，串行提交，可取消 |
| 首版 UI | 不写 client；设置页用原生 Config 表单，状态卡片可选 |

一句话：**把 Vault 当作只读真相源，把索引当作可重建、可订阅、可分页的派生数据服务。**

---

## 1. 目标与非目标

### 1.1 目标

1. 在 DSH 的插件设置中配置一个 Vault 绝对路径，并立即生效。
2. 扫描 Vault 中的 `.md` 文件与其他文件；Markdown 解析 frontmatter、标题、标签、别名、出链；其他文件至少建立文件级 metadata。
3. 把解析结果持久化到 DSH 的 storage domain，进程重启后复用，不重复解析未变化文件。
4. 基于解析结果建立出链、反链和链接解析结果，并支持增量更新。
5. 通过一个稳定的 Cordis 服务 `ctx.vaultIndex` 同时对外提供 metadata 查询和链接/反链查询。
6. 通过 `vault-index/*` 事件通知“数据已变化”，并明确事件顺序、代次和版本。
7. 生命周期、配置、持久化、文件访问全部使用 DSH 既有机制，不另造一套。

### 1.2 非目标

| 不做 | 原因 |
| --- | --- |
| 写入、重命名、删除 Vault 文件 | 本插件是索引器，不是 FileManager；DSH `ctx.fs` 的写/删除语义也不应被索引器绕过 |
| 全文检索引擎 | 首版只提供 metadata 与链接查询；全文搜索应由独立消费者/工具实现 |
| Markdown 渲染与编辑器 | 解析层保持无 DOM；显示属于其他 UI 插件 |
| 同步、OPFS、远端 Vault | 交给 `ctx.fs` 的 provider；插件不感知底层介质 |
| 多 Vault 同时激活 | v1 一个服务实例一个活动 Vault；缓存按 Vault 保留，切换时换 generation |
| 安全沙箱 | DSH Host 插件是可信代码；服务边界是开发契约，不是不可信代码隔离 |
| 动态注册自定义解析器 | 首版解析器随包发布；避免把运行时插件当解析器执行 |

---

## 2. 设计原则

1. **Vault 是真相，索引是可重建的派生数据。** 任何索引记录损坏都可以从文件重建，不能反过来把缓存当成权威。
2. **只读。** 索引器不写 Vault；未来若增加写能力，必须另设服务并经过 `ctx.fs` 的版本守卫与沙箱策略。
3. **配置用 DSH Config，不用自定义 settings 文件。** Vault 路径与索引选项是插件配置；设置页由 DSH 的配置表单投影。
4. **持久化用 `ctx.storageDomain`，不用自定义 JSON 归档。** 使用带 schema 校验、版本和变更事件的 domain。
5. **文件访问用 `ctx.fs`，不用 `node:fs` 绕过 provider。** 读取、列目录、监听都通过 DSH 的 seam，才能和沙箱、远端 provider 保持一致。
6. **服务契约先于实现。** 对外类型、事件、错误码、版本语义独立于扫描器/解析器细节。
7. **增量优先。** 首次全量扫描之后，只处理版本变化的文件；界面刷新不得触发全库扫描。
8. **失败要分级。** 配置错误、存储错误要响亮；单个文件解析失败只影响该文件，不能拖垮整个索引。
9. **事件是通知，不是事务。** 事件在提交后发出；消费者以 `generation + revision` 判断新鲜度，不能依赖事件重放恢复状态。
10. **不要预防性拆分。** 一个包同时提供 service definition 和 provider；只有出现第二种 Vault 后端时，才拆定义包。

---

## 3. 从 cnote 继承什么、替换什么

cnote 的 Vault/MetadataCache 已经验证过职责拆分。迁移到 DSH 时，保留语义，替换运行时设施。

| cnote 概念 | DSH 对应 | 处理方式 |
| --- | --- | --- |
| `Vault` 聚合与文件树 | `ctx.fs` + 扫描器 | 重写为薄适配层；不迁移 `adapters/`、OPFS、同步 |
| `VaultAdapter` | `dsh-fs-local` / `dsh-fs-sandbox` 等 provider | 不感知 provider；只用 `ctx.fs` 契约 |
| `expectedContentHash` | `FsVersion` 不透明版本令牌 | 用于判断文件是否变化；**不解析、不假设它等于内容哈希** |
| `mtime + size` 快路径 | `FsVersion + size` | `ctx.fs` 不暴露 mtime；不要伪造修改时间 |
| `MetadataCache` | `VaultIndexService` | 保留“路径记录 / 内容解析 / 派生链接索引”的分层 |
| `.cnote/metadataCache` 归档 | `ctx.storageDomain` | 使用 schema 校验的 per-record domain，不写 Vault |
| `EventEmitter` 事件 | Cordis `ctx.emit/on` | 事件名加 `vault-index/` 前缀；监听自动清理 |
| `initialized` / `onResolved` | `ready` / `resolved` | 首次就绪与后续增量分离 |
| `whenReady` / `whenSettled` | 同名服务方法 | 保留“首次就绪”和“当前队列稳定”的区别 |
| 插件权限/路径校验 | `inject` + Config + 服务契约 | DSH Host 插件可信；服务内部仍做路径与大小校验 |

### 3.1 从 cnote 学到的四条关键经验

1. **路径与内容分开。** cnote 把 `StoredPathMetadata` 与 `StoredContentMetadata` 分开，内容按哈希去重。DSH 版可以简化为“每个文件一条记录”，但必须保留 `contentHash` 字段，避免同内容重复解析，并让重命名后的解析结果可复用。
2. **`initialized` 不等于 `settled`。** 首次扫描完成之后，增量更新仍可能在进行。对外必须同时提供 `ready` 与 `whenSettled()`，不能把“当前计数为 0”当成完成。
3. **反链不能只按来源路径判断。** 一个文件改名或改别名，会影响所有引用它的来源。cnote 用 `linkIdentityKeys + dirtyLinkSources` 只重算受影响的来源；DSH 版应沿用这个思路，而不是每次全量重算。
4. **不要在索引队列内部等待自身稳定。** cnote 的 `whenSettled` 会先等 Vault，再等更新队列；如果从更新队列内部再调用，就会死锁。DSH 版同样要禁止。

### 3.2 不继承的部分

- 不迁移 CodeMirror 解析器；Host 解析器必须是纯函数、无 DOM。
- 不迁移 worker 与增量归档压缩；首版用异步分批，性能不足再加 worker。
- 不迁移 FileManager 的双链改写；只读索引不修改原文。
- 不迁移 cnote 的 `.cnote` 配置；DSH 配置属于插件 Config。

> 旧稿 [Cnote × DSH 插件化改造设计](dsh-plugin-design.md) 中的“mtime 增量”是浏览器 Vault 的经验，不适用于 `ctx.fs`；本文以 `FsVersion + size` 为准。旧稿里的日记/捕获设计仍然有效，但不属于本插件。

### 3.3 与旧稿的关系

旧稿描述的是“cnote 整体拆成 DSH 能力”的路线；本文只落地其中**最底层、最可复用**的 Vault Index 服务。两者不冲突：

- 旧稿的 `cnote-vault` / `cnote-index` 可以作为本文服务的消费者或后续写服务。
- 旧稿的 journal/capture/tools 不进入本文范围。
- 如果后续要做写服务，应另立 `ctx.vault`，不要给 `ctx.vaultIndex` 增加写方法。

---

## 4. 总体架构

```mermaid
flowchart LR
  subgraph Host["DSH Host"]
    CFG["插件 Config<br/>vaultPath / 排除 / watch"]
    FS["ctx.fs<br/>readText / listDir / watch"]
    SCAN["Vault Scanner<br/>路径过滤 + stat/version"]
    PARSE["Metadata Parser<br/>Markdown AST + 其他文件"]
    IDX["VaultIndexService<br/>队列 / 代次 / revision"]
    STORE["ctx.storageDomain<br/>per-vault domain"]
    API["ctx.vaultIndex<br/>metadata + links"]
    EV["vault-index/*<br/>Cordis events"]
    CFG --> IDX
    FS --> SCAN
    SCAN --> PARSE
    PARSE --> IDX
    IDX --> STORE
    IDX --> API
    IDX --> EV
  end
  CONSUMER["其他 Host 插件<br/>inject: ['vaultIndex']"] --> API
  CONSUMER --> EV
  UI["设置页<br/>Config 表单"] --> CFG
```

### 4.1 Host-only 优先

首版不需要 client bundle：

- Vault 路径与索引选项由 DSH 的 **插件配置表单**编辑；这就是设置页。
- 服务与事件都是 Host 侧能力；其他 Host 插件通过 `inject` 使用。
- 需要展示索引状态时，再加一个可选的客户端状态卡片；它只读，不建立第二套配置或数据存储。

这样可以把首版风险集中到扫描、解析、持久化和事件一致性上，而不是 UI。

### 4.2 服务边界

```text
Config ──> VaultIndexService ──> ctx.vaultIndex
                    │                  │
                    ├─ metadata ───────┤ getFile / getMetadata / listFiles / findByTag
                    ├─ links ──────────┤ getOutgoingLinks / getBacklinks / resolveLink
                    └─ changes ────────┴─ vault-index/ready|changed|resolved|error
```

`ctx.vaultIndex` 是**唯一**对外入口；`Scanner`、`Parser`、`Store` 都是内部实现，不注册为服务。这样消费者不会被绑定到存储格式或解析器版本。

---

## 5. 包与模块

### 5.1 目录结构

```text
dsh-vault-index/
├─ package.json
├─ cordis.patch.yml
├─ tsconfig.json
├─ README.md
├─ src/
│  ├─ index.ts             # name / inject / Config / apply
│  ├─ config.ts            # Config schema、路径与选项归一化
│  ├─ api.ts               # 公开类型、Context/Events 声明合并
│  ├─ service.ts           # VaultIndexService（对外服务）
│  ├─ status.ts            # 状态、错误、诊断信息
│  ├─ scanner.ts           # 递归扫描、路径过滤、目录 watcher
│  ├─ watcher.ts           # watch/poll 策略与降级
│  ├─ parser/
│  │  ├─ markdown.ts       # frontmatter + AST + 标题/标签/链接
│  │  ├─ files.ts          # MIME、图片尺寸、其他文件 metadata
│  │  └─ types.ts
│  ├─ links.ts             # 链接解析、反链、受影响来源
│  ├─ store.ts             # domain spec、加载/保存/恢复
│  ├─ indexer.ts           # 队列、代次、revision、提交
│  └─ errors.ts
└─ test/
   ├─ parser.test.ts
   ├─ links.test.ts
   ├─ store.test.ts
   ├─ indexer.test.ts
   └─ fixtures/
```

如果之后要加客户端状态卡片，再增加 `src/client/`、`exports["./client"]` 和 client 构建配置（tsdown 的 lazy-CJS factory）；不要在首版为了一个路径输入框引入 client bundle。

### 5.2 package.json 骨架

```jsonc
{
  "name": "dsh-vault-index",
  "version": "0.1.0",
  "type": "module",
  "main": "lib/index.js",
  "types": "lib/types/index.d.ts",
  "exports": {
    ".": {
      "types": "./lib/types/index.d.ts",
      "default": "./lib/index.js"
    },
    "./package.json": "./package.json"
  },
  "files": ["lib", "cordis.patch.yml", "README.md"],
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" }
  },
  "engines": {
    "dsh": ">=0.2.1-rc.3 <0.3.0"
  },
  "peerDependencies": {
    "@deepseek-ai/cordis": "~4.0.5",
    "@deepseek-ai/dsh-fs": "0.2.1-rc.3",
    "@deepseek-ai/dsh-storage": "0.2.1-rc.3",
    "@deepseek-ai/dsh-storage-domain": "0.2.1-rc.3",
    "@deepseek-ai/schemastery": "~3.18.5",
    "zod": "4.4.3"
  },
  "dependencies": {
    "yaml": "^2.9.0",
    "picomatch": "^4.0.2"
  }
}
```

要点：

- `peerDependencies` 只放与 Host 共享实例的 DSH 包；`zod` 必须与 `dsh-storage-domain` 共享同一实例，放 peer，避免双份 `instanceof` 导致 schema 不被识别。`yaml`、`picomatch` 可以独立打包。
- `dsh.bundle.patch` 让 `dsh plugin add` 认出这是组合包。
- 没有 client 声明时，这个包是纯 Host 插件；设置页仍由 DSH 的插件配置表单提供。
- 版本基线必须与目标 profile 的 DSH 版本一致；升级 DSH 后先重新核对 peer 范围和 `Config` 行为。

### 5.3 cordis.patch.yml

```yaml
- insert:
    - id: vault-index
      name: dsh-vault-index
```

`id` 在 profile 中唯一；`name` 必须等于包名。不要在 patch 里预填绝对路径，路径属于用户配置。

### 5.4 apply 与 Service

```ts
import type { Context } from '@deepseek-ai/cordis'
import { VaultIndexService } from './service.ts'
import { Config } from './config.ts'

export const name = 'vault-index'
export const inject = ['fs', 'storageDomain']
export { Config }

export function apply(ctx: Context, config: Config): void {
  // Service 在构造时通过 super(ctx, 'vaultIndex') 注册自己。
  const service = new VaultIndexService(ctx, config)

  // volatile 字段提交后立即可读；由 service 自己决定是否重建 generation。
  ctx.on('loader/volatile-update', () => {
    void service.onConfigUpdate()
  })

  // Service 注册随 fiber 自动移除；这里负责 watcher、定时器、存储句柄。
  ctx.effect(() => () => service.dispose())
}
```

不要用 `ctx.get('vaultIndex')` 在 `apply` 里自取；服务实例由当前插件持有，注入者通过 `ctx.vaultIndex` 获取。

`inject = ['fs', 'storageDomain']` 是硬依赖：目标 profile 没有挂载文件系统或 storage domain 时，插件不激活。这是正确的失败方式；不要用 `ctx.get` 静默降级成“只扫描不持久化”，否则用户会以为索引已经保存。

---

## 6. 公共契约

### 6.1 命名

| 项 | 值 |
| --- | --- |
| npm 包 | `dsh-vault-index` |
| Cordis 服务名 | `vaultIndex` |
| 事件前缀 | `vault-index/` |
| storage domain | `vault-index-v1-<vaultKey>` |
| 配置命名空间 | 当前 profile entry id（由 DSH 管理） |

服务名不要用 `vault`：它太泛，容易与未来的写服务、文件树服务冲突。`vaultIndex` 明确表示“索引”，也为将来的 `vault` 写服务留出名字。

### 6.2 数据类型

以下为对外契约的示意，实际实现应放在 `src/api.ts` 并从包根导出。

```ts
export type VaultFileKind = 'note' | 'attachment' | 'other'
export type LinkKind = 'wiki' | 'markdown' | 'embed'
export type JsonValue =
  | null | boolean | number | string
  | JsonValue[]
  | { [key: string]: JsonValue }

export interface VaultHeading {
  level: number
  text: string
  line: number
}

export interface VaultFileSummary {
  /** Vault 相对路径，POSIX 分隔符，不带前导斜杠。 */
  path: string
  name: string
  extension: string
  kind: VaultFileKind
  size: number
  /** 解析内容的 SHA-256；附件默认不计算，可能为 null。 */
  contentHash: string | null
  title: string
  tags: readonly string[]
  aliasCount: number
  linkCount: number
  /** 索引时间，不是文件修改时间。 */
  indexedAt: number
  parseError: VaultFileError | null
}

export interface VaultMetadata {
  title: string
  aliases: readonly string[]
  tags: readonly string[]
  frontmatter: Readonly<Record<string, JsonValue>>
  headings: readonly VaultHeading[]
  /** 其他文件的轻量 metadata；Markdown 为 null。 */
  attachment: {
    mime: string
    width?: number
    height?: number
  } | null
}

export interface VaultLink {
  source: string
  kind: LinkKind
  /** 链接中的原始目标文本，保留 anchor/alias 之前的形式。 */
  targetRaw: string
  /** 已解析的 Vault 路径；未解析、歧义或外部链接为 null。 */
  targetPath: string | null
  anchor: string | null
  label: string | null
  /** 1-based 行号。 */
  line: number
  /** 1-based 列号。 */
  column: number
  external: boolean
}

export interface VaultBacklink {
  source: string
  links: readonly VaultLink[]
}

/** 持久化用的原始出链；不含 source/targetPath 这类派生字段。 */
export interface StoredLink {
  kind: LinkKind
  targetRaw: string
  anchor: string | null
  label: string | null
  line: number
  column: number
  external: boolean
}

export type LinkResolution =
  | {
      kind: 'resolved'
      path: string
      via: 'exact' | 'relative' | 'stem' | 'filename' | 'alias'
      anchor: string | null
    }
  | {
      kind: 'ambiguous'
      candidates: readonly {
        path: string
        via: 'exact' | 'relative' | 'stem' | 'filename' | 'alias'
      }[]
    }
  | { kind: 'missing' }
```

### 6.3 查询与状态

```ts
export interface VaultQuery {
  kind?: VaultFileKind
  /** 只查某个目录及其子目录；空字符串表示根。 */
  folder?: string
  /** 标签匹配大小写不敏感。 */
  tag?: string
  extension?: string
  limit?: number
  cursor?: string | null
}

export interface VaultFilePage {
  generation: number
  revision: number
  total: number
  items: readonly VaultFileSummary[]
  nextCursor: string | null
}

export type VaultIndexPhase =
  | 'unconfigured'
  | 'opening'
  | 'scanning'
  | 'resolving'
  | 'ready'
  | 'updating'
  | 'error'
  | 'disposed'

export interface VaultIndexErrorInfo {
  code: VaultIndexErrorCode
  message: string
  /** Vault 相对路径；配置/存储错误时可能没有。 */
  path?: string
  /** 可选的底层原因，已脱敏。 */
  cause?: string
}

export interface VaultIndexStatus {
  apiVersion: 1
  /** 每次启动或切换 Vault 加一；消费者用它丢弃旧 generation 的事件。 */
  generation: number
  /** 同一 generation 内每次提交加一。 */
  revision: number
  phase: VaultIndexPhase
  ready: boolean
  settled: boolean
  /** 配置中的绝对路径。 */
  configuredPath: string | null
  /** 当前正在服务的绝对路径；配置验证失败时仍可能是旧路径。 */
  activePath: string | null
  persistence: 'ok' | 'degraded' | 'unavailable'
  fileCount: number
  noteCount: number
  attachmentCount: number
  linkCount: number
  unresolvedLinkCount: number
  pendingFiles: number
  /** 致命/降级错误；单个文件的错误在 batch.errors 中。 */
  lastError: VaultIndexErrorInfo | null
  /** 新路径验证失败等配置错误；保留旧索引时也会出现。 */
  configError: VaultIndexErrorInfo | null
  lastReadyAt: number | null
  lastSettledAt: number | null
}
```

### 6.4 服务接口

```ts
export interface VaultIndexService {
  readonly apiVersion: 1
  readonly status: VaultIndexStatus

  /** 首次完整索引（含链接解析）完成；失败时 reject。 */
  whenReady(): Promise<void>
  /** 当前更新队列稳定；不发起扫描，也不能在队列内部调用。 */
  whenSettled(): Promise<void>

  listFiles(query?: VaultQuery): VaultFilePage
  getFile(path: string): VaultFileSnapshot | null
  getMetadata(path: string): VaultMetadata | null

  getOutgoingLinks(path: string): readonly VaultLink[]
  getBacklinks(path: string): readonly VaultBacklink[]
  resolveLink(target: string, from?: string): LinkResolution

  getTags(): readonly string[]
  findByTag(tag: string, query?: Omit<VaultQuery, 'tag'>): VaultFilePage

  /**
   * 请求重新检查指定路径；省略 paths 表示重新扫描文件树。
   * 返回本次请求所触发批次稳定后的 Promise，不等待其他排队的批次。
   */
  refresh(paths?: readonly string[]): Promise<void>
}
```

`VaultFileSnapshot` 是 `VaultFileSummary` 加完整 metadata 和出链：

```ts
export interface VaultFileSnapshot extends VaultFileSummary {
  metadata: VaultMetadata
  outgoing: readonly VaultLink[]
}
```

`status` 与所有查询结果都应是**冻结快照**：服务内部状态变化时替换对象，而不是原地修改。这样消费者在一次同步读取内看到的是一致视图，也可以安全地保存 `status` 做比较。`getBacklinks` 等返回的数组必须复制或冻结，不能把内部 `Map`/`Set` 暴露出去。

`ready` 之前，查询方法返回空数组、空页或 `null`；实现不得把持久化缓存提前暴露成“已就绪”数据。需要数据的消费者先 `await whenReady()` 或监听 `ready`。`generation` 是进程内代次，重启后从 1 开始；`revision` 从持久化的 `global.revision` 继续递增，保证同一个 Vault 的索引版本可比较。

### 6.5 错误码

```ts
export type VaultIndexErrorCode =
  | 'VAULT_NOT_CONFIGURED'
  | 'VAULT_PATH_INVALID'
  | 'VAULT_NOT_FOUND'
  | 'VAULT_NOT_DIRECTORY'
  | 'VAULT_PERMISSION_DENIED'
  | 'VAULT_LIMIT_EXCEEDED'
  | 'VAULT_SCAN_ABORTED'
  | 'VAULT_SUPERSEDED'
  | 'VAULT_IO_ERROR'
  | 'VAULT_PARSE_FAILED'
  | 'VAULT_UNSUPPORTED_FILE'
  | 'VAULT_STORAGE_FAILED'
  | 'VAULT_STORAGE_DEGRADED'
  | 'VAULT_CURSOR_STALE'
  | 'VAULT_DISPOSED'

/** 单个文件的非致命错误；不会 reject whenReady。 */
export interface VaultFileError {
  path: string
  code:
    | 'VAULT_IO_ERROR'
    | 'VAULT_PARSE_FAILED'
    | 'VAULT_UNSUPPORTED_FILE'
    | 'VAULT_LIMIT_EXCEEDED'
    | 'VAULT_PERMISSION_DENIED'
  message: string
}
```

错误以 `VaultIndexError` 抛出，`code` 稳定；消费者按 code 分支，不解析 message。单文件解析错误不抛给调用者，放进 `batch.errors` 或 `file.parseError`。

```ts
export class VaultIndexError extends Error {
  constructor(
    readonly code: VaultIndexErrorCode,
    message: string,
    readonly path?: string,
  ) {
    super(message)
    this.name = 'VaultIndexError'
  }
}
```

### 6.6 声明合并

```ts
import type { VaultIndexService } from './service.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    vaultIndex: VaultIndexService
  }

  interface Events {
    'vault-index/ready': (status: VaultIndexStatus) => void
    'vault-index/changed': (batch: VaultChangeBatch) => void
    'vault-index/resolved': (batch: VaultResolvedBatch) => void
    'vault-index/error': (error: VaultIndexErrorInfo) => void
    'vault-index/config-changed': (change: VaultConfigChange) => void
  }
}
```

消费者只需要：

```ts
import type {} from 'dsh-vault-index'
export const inject = ['vaultIndex']
```

这个 type-only import 会加载声明合并；运行时不会引入实现。若消费者不想硬依赖包，可以用 `ctx.get('vaultIndex')` 加本地结构类型，但会失去类型安全，不推荐作为默认。

### 6.7 消费者示例

```ts
import type { Context } from '@deepseek-ai/cordis'
import type {} from 'dsh-vault-index'

export const name = 'backlink-panel'
export const inject = ['vaultIndex']

export function apply(ctx: Context): void {
  const index = ctx.vaultIndex

  const refresh = async (): Promise<void> => {
    if (!index.status.ready) return
    try {
      const backlinks = index.getBacklinks(currentPath)
      renderBacklinks(backlinks)
    } catch (error) {
      ctx.logger.warn('backlink refresh failed: %s', String(error))
    }
  }

  if (index.status.ready) void refresh()
  ctx.on('vault-index/ready', () => { void refresh() })
  ctx.on('vault-index/changed', (batch) => {
    if (batch.upserts.includes(currentPath) || batch.removals.includes(currentPath)) {
      void refresh()
    }
  })
  ctx.on('vault-index/resolved', (batch) => {
    if (batch.targets.includes(currentPath)) void refresh()
  })
}
```

这段代码体现了三个契约：

- 首次用 `status.ready` 判断，而不是读空结果。
- 文件内容变化看 `changed`；反链变化看 `resolved`。
- 事件回调保持同步，异步刷新自行 catch；不要 `await` 长任务。

以上是 **Host 插件**的消费方式。浏览器侧 Client 插件不能直接 `inject: ['vaultIndex']`：它运行在另一个 Cordis 实例里，必须通过 Host 暴露的 `@Remote` 方法或显式 fetch 路由，再用 client model 消费。不要把 Host service 对象塞进 slot props。

---

## 7. 配置与设置页

> 实现修正：DSH `0.2.1-rc.3` 的 `settings.describe()` 已提供表单数据，但内置客户端没有通用表单页面；Host `Config` 不会自动出现在 Settings。实现保留 `Config` 与 `loader/volatile-update`，另用 `client.js` 在侧栏 Plugins 页的 `plugins.row.config` 注册 `dsh-vault-index#vault-index` 页面，读取同一份 volatile 配置。本节“设置页由 DSH 原生表单投影”的假设仅保留为设计依据。

### 7.1 Config schema

```ts
import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'

export interface Config {
  vaultPath: Volatile<string>
  exclude: Volatile<string[]>
  watchMode: Volatile<'auto' | 'directories' | 'poll' | 'off'>
  debounceMs: Volatile<number>
  pollIntervalMs: Volatile<number>
  maxFiles: Volatile<number>
  maxNoteBytes: Volatile<number>
  maxDirectoryWatchers: Volatile<number>
  parseImageDimensions: Volatile<boolean>
}

export const Config = z.object({
  vaultPath: z.string().default('')
    .description('Vault 根目录的绝对路径；留空表示未配置')
    .volatile(),
  exclude: z.array(z.string())
    .default(['.git', '.obsidian', 'node_modules', '.trash'])
    .description('按路径段匹配的排除规则；支持 * 和 ?')
    .volatile(),
  watchMode: z.union(['auto', 'directories', 'poll', 'off'])
    .default('auto')
    .description('auto：目录数在限额内用 watcher，否则轮询')
    .volatile(),
  debounceMs: z.number().min(100).max(5000).default(300).volatile(),
  pollIntervalMs: z.number().min(1000).max(300000).default(5000).volatile(),
  maxFiles: z.number().min(1).max(200000).default(50000).volatile(),
  maxNoteBytes: z.number().min(1024).max(64 * 1024 * 1024)
    .default(2 * 1024 * 1024).volatile(),
  maxDirectoryWatchers: z.number().min(0).max(4096).default(256).volatile(),
  parseImageDimensions: z.boolean().default(true).volatile(),
})
```

说明：

- 所有希望在设置表单里出现的字段都必须是 `volatile`。普通字段不进入表单 schema。
- `vaultPath` 用空字符串表示“未配置”，这样插件能安装、能在设置页里改路径，而不是因为必填项缺失直接加载失败。
- 不要在 schema 里做文件系统探测；schema 只做静态校验，路径是否存在由 service 在 `apply`/配置更新后检查。
- `exclude` 使用路径段匹配，不要直接当完整 glob 用；`picomatch` 只匹配相对路径，并显式禁止 `..`。

### 7.2 设置页形态

DSH 的插件配置表单会从活动 profile 的 entry 投影 `Config` 字段。对本插件：

```text
Settings → Plugins → Vault Index
  Vault path:       [ C:\Users\me\notes            ]
  Exclude:          [ .git, .obsidian, node_modules, .trash ]
  Watch mode:       [ auto v ]
  Debounce (ms):    [ 300 ]
  Poll interval:    [ 5000 ]
  Max files:        [ 50000 ]
  Max note bytes:   [ 2097152 ]
  Watch limit:      [ 256 ]
  Parse image dims: [x]
```

不需要另写“设置页”来保存这些值；另建一份设置存储会违反 DSH 的配置作用域约定。路径输入是文本框，保存后由 service 校验并显示状态。

如果目标 DSH 版本提供受支持的目录选择/原生对话框服务，可以再加“浏览”按钮；但不要在插件里直接 `import electron` 或猜私有 IPC。没有稳定接口时，文本框 + Host 校验比硬挂原生 UI 更可靠。

### 7.3 路径校验与切换

配置更新流程：

1. 读取 `vaultPath.get()`，做 trim、`~` 展开、`path.resolve`；必须是绝对路径。
2. 用 `ctx.fs.lstat` 检查路径：普通目录直接通过；符号链接则 `resolve` 后确认目标为目录；其他类型拒绝。Vault 根本身允许是用户选择的符号链接，但要固定 realpath，再以该目标作为扫描根。
3. 用 `ctx.fs.resolve` 得到根 `FsTarget`，再用 `ctx.fs.listDir(root)` 做一次可读性探测；**不要写探测文件**。
4. 如果新路径无效：设置 `configError`，保留旧 generation 继续服务；不要把健康的旧索引拆掉。
5. 如果新路径有效：递增 `generation`，中止旧扫描/watcher，关闭旧 domain，打开新 domain，开始新扫描。
6. 新 generation 首次完整索引完成后发 `vault-index/ready`；旧 generation 的迟到事件必须被 `generation` 过滤掉。

`configuredPath` 与 `activePath` 分开，正是为了表达“用户改了一个错误路径，但旧索引还在服务”的状态。设置页显示 `configError`，消费者继续用旧数据。

其他 volatile 字段不切换 generation：

- `exclude` 变化：触发一次全量 reconcile，删除被排除的文件，新增/恢复可见文件。
- `watchMode` / `debounceMs` / `pollIntervalMs` / `maxDirectoryWatchers` 变化：只重启 watcher/poller，不重建索引。
- `maxFiles` / `maxNoteBytes` 变化：从下一个扫描/解析任务开始生效；是否重新解析现有文件由显式的“重建”操作决定。
- 任何配置变化都先归一化成一个不可变配置快照；同一批字段更新只处理一次，不要为每个字段各启动一个扫描。

### 7.4 可选的状态卡片

首版可以不做。若要做，按当前 DSH 的 `plugins.detail.section` 契约注册一个只读卡片：

- 显示 `phase`、文件数、链接数、`lastError`、watch 模式。
- 提供“重新扫描”按钮时，动作应走 Host 的显式方法/路由，并做速率限制；不要在客户端直接读文件。
- 不要在该卡片里再保存一份 `vaultPath`；仍用 `form.mutate` 或配置表单。
- `dsh.client.inject` 不是 apply 顺序保证；用 `ctx.slots.inject('plugins.detail.section', ...)` 等待 owner 声明。

如果目标 DSH 版本没有稳定 slot 或 remote 契约，宁可不做卡片，也不要 body portal + 私有 DOM 选择器硬挂。

---

## 8. 持久化设计

### 8.1 为什么用 `ctx.storageDomain`

DSH 的 storage 子系统已经把“后端介质”和“数据语义”分开：

- `ctx.storage` 是 hub，不直接做 IO；
- `ctx.storageDomain` 打开带 schema 校验的 domain；
- 后端可以选择 `json` 或 `sqlite`，由 profile 配置；
- 每次持久写入后发 `domain/changed`，但本插件不需要把内部缓存变化转成公开事件。

目标 profile 需要挂载 `dsh-storage-domain` 与一个 storage 后端（DSH base 默认包含 `storage` + `storage-json` + `storage-domain`；自定义 profile 要自行核对）。本插件把 `storageDomain` 作为硬依赖，缺失时不会激活。

因此索引缓存应存到 domain，而不是 `.cnote/metadataCache` 之类的自定义归档。这样：

- schema 版本、损坏记录处理、原子写入由 domain 统一负责；
- 不污染用户 Vault；
- 不同 Vault 的缓存可以按 domain 名隔离；
- 未来换成 sqlite 后端不需要改业务代码。

### 8.2 Domain spec

```ts
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

const PARSER_VERSION = 1
const SCHEMA_VERSION = 1

// 以下 schema 只展示结构；VaultMetadataSchema / StoredLinkSchema /
// VaultFileErrorSchema 按 6.2 的公开类型去掉派生字段后定义。
const VaultFileRecord = z.object({
  path: z.string().min(1),
  kind: z.enum(['note', 'attachment', 'other']),
  size: z.number().int().nonnegative(),
  /** ctx.fs 的不透明 FsVersion；只做相等比较。 */
  sourceVersion: z.string(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  parserVersion: z.number().int(),
  indexedAt: z.number().int().nonnegative(),
  metadata: VaultMetadataSchema,
  /** 只存原始出链；targetPath 是派生数据，不持久化。 */
  links: z.array(StoredLinkSchema),
  parseError: VaultFileErrorSchema.nullable(),
})

function domainSpec(vaultKey: string) {
  return defineDomain({
    name: `vault-index-v1-${vaultKey}`,
    version: SCHEMA_VERSION,
    layout: 'per-record',
    invalidRecords: 'backup-and-skip',
    global: {
      schema: z.object({
        vaultPath: z.string(),
        parserVersion: z.number().int(),
        revision: z.number().int().nonnegative(),
        lastScanAt: z.number().int().nonnegative(),
      }),
      initial: {
        vaultPath: '',
        parserVersion: PARSER_VERSION,
        revision: 0,
        lastScanAt: 0,
      },
    },
    tables: {
      files: domainTable(VaultFileRecord),
    },
  })
}
```

设计选择：

- `layout: 'per-record'`：每个文件一条记录，适合大而稀疏的索引；避免 json 后端每次重写整个 unit。
- `invalidRecords: 'backup-and-skip'`：索引是派生数据，损坏一条不应让整个 Vault 打不开。
- `version` 是 schema 版本；不兼容变更时升版本并换 domain 名（`vault-index-v1-...` → `vault-index-v2-...`），不要原地迁移到一半。
- `global.parserVersion` 用于“解析器升级后重解析所有笔记”；文件级 `parserVersion` 让未变文件可以跳过。
- 不持久化 `targetPath` 和反链：它们依赖全库其他文件，加载时重算，避免跨记录不一致。

### 8.3 按 Vault 隔离

`vaultKey = sha256(normalizedVaultPath).slice(0, 12)`，domain 名为 `vault-index-v1-<vaultKey>`。

- 切换 Vault 不删除旧缓存；切回来可以复用。
- 不把多个 Vault 混在一个 domain 里，避免“过滤 vaultPath”带来的陈旧记录。
- domain 名必须匹配 storage 的 `UNIT_NAME_RE`；只用小写十六进制和安全前缀。
- 旧 schema/旧 Vault 的 domain 不自动清理；在 README 里说明可手动清理的位置，或后续提供管理命令。

### 8.4 启动恢复

```text
1. 打开 domain
2. 读取 global meta
3. 读取全部 file records（schema 已校验）
4. 构建内存 maps：path / stem / name / alias / outgoing
5. 解析所有 records 的 links，构建 backlinks
6. 扫描 Vault 根目录，对比 sourceVersion + size + parserVersion
7. 解析新增/变化文件，删除消失文件
8. 提交一个 batch，更新 global revision
9. 设置 ready，发 ready 事件
```

关键点：

- 第 5 步必须重算链接解析；不能直接信任上次的 `targetPath`。
- 第 6 步是“对账”，不是“全量重解析”；只有版本变化才读正文。
- 如果 `global.vaultPath` 与当前根不一致，视为缓存损坏，清空内存并重新索引；不要用旧记录服务新 Vault。
- 如果 `global.parserVersion` 与 `PARSER_VERSION` 不一致，所有 note 重新解析；附件只更新 stat。
- 启动时 storage 不可用属于致命错误：`whenReady()` reject，status `error`；不要静默退化成“每次全量解析”。

### 8.5 写入顺序与崩溃恢复

每个文件的提交顺序：

```text
逐个文件: parse -> files.put(path, record)
批次提交: 更新内存 -> global.set(meta with revision) -> emit
```

因为“一个文件一条记录”，单文件内容是原子的；不存在“文件记录已写、内容记录没写”的半状态。`global` 每个批次写一次，而不是每个文件写一次。崩溃可能留下：

- 新记录已写，global revision 没更新：下次启动扫描会以文件版本为准，最多重复一次解析/提交。
- 旧记录还在，文件已删除：启动对账会删除。
- global 的 parserVersion 已更新，部分文件记录还是旧 parserVersion：启动时按文件级版本重解析。

不需要 WAL；索引是派生数据，最坏情况是全量重建。

### 8.6 写入失败

- 启动时 domain 打不开：`VAULT_STORAGE_FAILED`，`whenReady` reject，status `error`。
- 运行中单次 `table.put` 失败：保留内存索引，`persistence = 'degraded'`，发 `vault-index/error`；下一个批次重试写入该文件。
- `global.set` 失败：revision 不前进；消费者会看到重复 revision/事件，必须按路径去重。
- 不把“写入失败”伪装成成功；状态和错误事件都要可见。

### 8.7 不在 Vault 里写缓存

索引缓存写在 `$DSH_HOME` 管理的 storage 后端，不写 `<vault>/.cnote` 或 `<vault>/.dsh`。原因：

- 不污染用户笔记库和 git 工作区；
- 不触发自己的 watcher；
- 不需要处理“缓存文件被同步/被用户删除”；
- 与 DSH 的配置/存储作用域一致。

---

## 9. 扫描、解析与索引流水线

### 9.1 路径模型

对外只使用 **Vault 相对路径**：

- POSIX `/` 分隔符，不带前导 `/`；
- 拒绝空段、`.`、`..`、`\0`；
- 不返回绝对路径（`status.activePath` 除外，它是管理信息）；
- 大小写：路径原样保留；链接解析用大小写不敏感 key，遇到仅大小写不同的冲突按歧义处理。

配置路径是宿主机绝对路径；内部用 `path.resolve` 归一化，再用 `ctx.fs.resolve` 得到 `FsTarget`。`FsTarget` 是不透明身份，不持久化、不跨重启复用。

### 9.2 扫描

```ts
interface ScanEntry {
  path: string
  target: FsTarget
  size: number
  /** FsDirEntry.version 可能缺失；缺失时补 stat。 */
  version?: string
}

async function scan(root: FsTarget, signal: AbortSignal): Promise<ScanEntry[]> {
  const out: ScanEntry[] = []
  const stack: Array<{ target: FsTarget; path: string }> = [{ target: root, path: '' }]
  while (stack.length > 0) {
    const dir = stack.pop()!
    const children = await ctx.fs.listDir(dir.target, signal)
    for (const child of children) {
      const path = dir.path ? `${dir.path}/${child.name}` : child.name
      if (!isVisible(path)) continue
      if (!ctx.fs.contains(root, child.target)) continue // 符号链接逃逸
      if (child.type === 'directory') {
        stack.push({ target: child.target, path })
      } else if (child.type === 'file') {
        out.push({ path, target: child.target, size: child.size, version: child.version })
      }
    }
  }
  return out
}
```

- 并发 `listDir` 控制在 4–8；每个目录的结果按名称排序，保证确定性。
- 跳过 `symlink`/`other`；如果根目录本身是用户选择的符号链接，先 realpath 固定根，再对子项做 `contains`。
- 排除规则按路径段匹配（`.git`、`node_modules`、`.obsidian`），不要用“包含子串”判断。
- 文件数超过 `maxFiles` 时中止本次扫描并报 `VAULT_LIMIT_EXCEEDED`，不要发布半份索引。
- `child.version` 可能缺失；缺失时用 `ctx.fs.stat(child.target)` 取版本，再缺失则回退到“本文件总是重新哈希/解析”。

### 9.3 变化判断

```ts
function isUnchanged(prev: VaultFileRecord, next: ScanEntry): boolean {
  return prev.sourceVersion === next.version &&
    prev.size === next.size &&
    prev.parserVersion === PARSER_VERSION
}
```

- `sourceVersion` 是 `FsVersion` 字符串，只做相等比较；不要解析成 mtime/inode。
- 不要用 `mtime`：`ctx.fs` 不提供，而且 provider 可能不是本地文件系统。
- 如果 provider 的 `version` 不稳定（例如远端每次连接都变），首版会保守地重新解析；也可以启用可配置的内容哈希校验。这是性能与正确性的显式权衡，不要偷偷用 mtime 猜测。

### 9.4 Markdown 解析

解析器必须是纯函数、无 DOM、可单测：

```ts
interface ParsedNote {
  frontmatter: Record<string, JsonValue>
  title: string
  aliases: string[]
  tags: string[]
  headings: VaultHeading[]
  links: StoredLink[]
  parseError: VaultFileError | null
}

function parseMarkdown(content: string, path: string): ParsedNote
```

规则：

- frontmatter：只接受文件开头 `---` 到 `---`/`...`；限制 64 KiB；YAML 使用 core schema，禁止自定义 tag；设置 alias 数量/深度上限，防止 billion laughs。
- YAML 解析失败：`frontmatter = {}`，继续解析正文；记录 `parseError`，不要丢弃整个文件。
- 标题：frontmatter `title` > 第一个 H1 > 文件名 stem；ATX `#` 与 Setext 标题都要识别；记录 level/text/line，供 anchor 使用。
- 标签：frontmatter `tags`（字符串或数组）+ 正文中的 `#tag`；只在文本节点识别，跳过代码块、行内代码、URL；trim、去 `#` 前缀、按大小写不敏感去重，保留首次出现的写法。
- 别名：frontmatter `aliases`/`alias`，字符串或数组；trim、去重。
- 链接：`[[target|alias]]`、`![[target]]`、`[label](target)`、`![alt](target)`、引用式链接、自动链接；用 AST 节点位置，不用正则扫全文。
- 代码块/行内代码里的 `[[...]]`、`#tag` 不算链接/标签。
- 所有解析结果归一化为 JSON 兼容值；Date、BigInt、NaN 等转换成字符串/拒绝，避免 storage schema 失败。
- 内存维护一个有上限的 `contentHash -> ParsedNote` 缓存：相同内容出现在多个路径时复用解析结果（重命名也受益）；缓存按 LRU 淘汰，不持久化。
- 单文件超过 `maxNoteBytes`：不读正文，记录 `VAULT_LIMIT_EXCEEDED`，仍保留 stat metadata。
- 解析失败只影响该文件；记录错误并在下次版本变化/parserVersion 变化时重试。

### 9.5 其他文件 metadata

其他文件默认**不读正文**，只建立文件级 metadata：

```ts
interface AttachmentMetadata {
  mime: string
  width?: number
  height?: number
}
```

- `.png/.jpg/.jpeg/.gif/.webp`：可用 `ctx.fs.readByteRange` 读取有限头部（如 64 KiB）解析尺寸；失败不影响文件记录。
- `.pdf`：首版只给 MIME；页数等需要 PDF 解析器，作为后续扩展。
- `.json/.yaml/.csv` 等：默认 stat-only；不解析内容，避免把大文件/不可信结构带进索引。
- 未知扩展：`kind: 'other'`，`mime` 用扩展映射或 `application/octet-stream`。
- 不计算附件内容哈希（除非未来显式配置）；附件变化用 `sourceVersion + size` 判断。
- 解析器扩展点保持在包内，不做运行时动态注册；如果确实需要，另拆 provider 包并重新评估安全/生命周期。

### 9.6 链接解析

建立以下内存索引：

```text
byPath:  exact vault-relative path, case-insensitive key -> original path
byStem:  basename without .md, case-insensitive -> Set<path>
byName:  basename, case-insensitive -> Set<path>
byAlias: alias, case-insensitive -> Set<path>
outgoing: source path -> resolved link[]
backlinks: target path -> Map<source, links[]>
```

解析优先级：

| 链接类型 | 解析顺序 |
| --- | --- |
| `[[wiki]]` / `![[embed]]` | 精确相对路径（可补 `.md`）→ 唯一 stem → 唯一 filename → 唯一 alias |
| `[md](relative.md)` | 相对来源目录的路径（可补 `.md`）→ 精确 Vault 路径；不做全局 stem/alias 回退 |
| `[md](https://...)` | 外部链接；保留在 outgoing，标记 `external: true`，不进入反链 |
| `![](...)` 图片/附件 | 同 Markdown 相对路径；附件也建立反链 |

规则：

- 目标先做 URL decode、`\` → `/`、去 query；`#anchor` 拆出 `anchor`。
- `..` 只在来源目录内解析；解析结果必须仍在 Vault 根内，否则按 missing 处理。
- 唯一候选才 resolved；多候选返回 `ambiguous` + 排序后的 candidates，绝不随便挑一个。
- 链接解析是**全库相关**的；新文件、删除、改名、alias 变化都可能让原本 missing 的链接变成 resolved，或反之。
- 增量更新时只重算受影响的来源：用变化的 identity keys（path/stem/name/alias）标记 `dirtyLinkSources`，再重算这些来源的 outgoing 和 backlinks。
- 反链按 target 分组，保留每次链接出现的 line/column/anchor；同一来源多次链接同一目标不合并成一条。
- anchor 首版只记录、不校验标题是否存在；未来可加 `anchorExists`，但不要因此把整条链接判为 unresolved。

### 9.7 增量提交流水线

```text
scan/reconcile
  -> diff: added / changed / removed
  -> parse changed notes (bounded concurrency)
  -> build new records
  -> update memory maps + re-resolve dirty sources
  -> persist changed records
  -> generation/revision++
  -> status update
  -> emit changed (files)
  -> emit resolved (link sources/targets)
```

首次扫描走同一条流水线，但：

- 不发逐文件 `changed`；只发一次 `ready`。
- 不要求逐文件 UI 刷新；状态里提供 `pendingFiles`/`phase`。
- 首次 ready 之前，所有查询返回空/`null`，消费者必须检查 `ready`。

---

## 10. 事件设计

### 10.1 事件表

| 事件 | 时机 | 载荷 | 消费者 |
| --- | --- | --- | --- |
| `vault-index/ready` | 新 generation 首次完整索引完成 | `VaultIndexStatus` | 所有消费者做首次加载 |
| `vault-index/changed` | 增量批次提交后，文件 metadata 变化 | `VaultChangeBatch` | 单文件视图、列表、标签面板 |
| `vault-index/resolved` | 链接图变化后 | `VaultResolvedBatch` | 反链、出链、图谱、聚合 |
| `vault-index/error` | 致命/降级错误 | `VaultIndexErrorInfo` | 设置页、诊断 |
| `vault-index/config-changed` | 路径/配置切换开始或失败 | `VaultConfigChange` | 消费者清空旧视图 |

```ts
export interface VaultChangeBatch {
  apiVersion: 1
  generation: number
  revision: number
  cause: 'watch' | 'manual' | 'config' | 'retry'
  upserts: readonly string[]
  removals: readonly string[]
  metadataChanged: readonly string[]
  linkSourcesChanged: readonly string[]
  errors: readonly VaultFileError[]
}

export interface VaultResolvedBatch {
  apiVersion: 1
  generation: number
  revision: number
  cause: 'watch' | 'manual' | 'config' | 'retry'
  /** 出链解析结果变化的来源文件。 */
  sources: readonly string[]
  /** 反链发生变化的 target 文件。 */
  targets: readonly string[]
}

export interface VaultConfigChange {
  apiVersion: 1
  generation: number
  configuredPath: string | null
  activePath: string | null
  error: VaultIndexErrorInfo | null
}
```

### 10.2 顺序与一致性

- 先提交内存/持久化，再更新 `revision`，再发事件；事件里看到的数据必须是已提交的。
- 同一批次的 `changed` 先于 `resolved`；消费者不要在 `changed` 回调里假设反链已经更新，反链看 `resolved`。
- `ready` 之前不发 `changed`/`resolved`；`ready` 本身表示 metadata 与链接都已可用。
- 每个事件带 `generation + revision`；消费者应丢弃 `generation` 不符或 `revision` 倒退的事件。
- `config-changed` 在切换开始和失败时都可能出现：`error` 非空表示新路径未生效，消费者应继续使用旧数据；只有 `activePath`/`generation` 真正变化时才清空并等待新的 `ready`。
- `emit` 是同步广播：监听器必须快速、不能 throw、不能 `await`。需要异步刷新就 `void refresh().catch(...)`。
- 不用 `waterfall`/`bail` 做数据变更通知；没有消费者能否决索引。
- 事件不重放；需要恢复状态的消费者先读 `status` + 查询，再订阅。

### 10.3 消费者初始化模板

```ts
const index = ctx.vaultIndex

const load = () => {
  if (!index.status.ready) return
  // 读 metadata 或反链，渲染
}

if (index.status.ready) load()
ctx.on('vault-index/ready', load)
ctx.on('vault-index/changed', (batch) => {
  if (batch.upserts.includes(path) || batch.removals.includes(path)) load()
})
ctx.on('vault-index/resolved', (batch) => {
  if (batch.targets.includes(path)) load()
})
```

不要这样做：

- 在每次 render/refresh 时调用 `listFiles()` 全库扫描；
- 用 `pendingFiles === 0` 判断首次加载完成；
- 在 `vault-index/changed` 回调里 `await index.whenSettled()`（可能死锁/拖住事件）；
- 只监听 `changed` 就认为反链已更新。

---

## 11. 生命周期与并发

### 11.1 状态机

```text
unconfigured
   │ path set
   ▼
opening ──> scanning ──> resolving ──> ready
   │            │             │          │
   │            └── error <───┘          │ incremental
   ▼                                    ▼
 error <──────────────────────────── updating ──> ready
   │
   └── path changed / disposed
```

`ready` 之后仍可能是 `updating`；`settled` 表示当前队列为空。`status.ready` 和 `status.settled` 分开表达，避免消费者把“暂时空闲”当成“永远完整”。

### 11.2 generation 与取消

- 每次启动/路径切换创建新的 `AbortController`，`generation++`。
- 扫描、解析、存储加载都接收 `signal`；每个 `await` 后检查 generation。
- 旧 generation 的迟到结果直接丢弃，不能写内存、不能发事件。
- 旧 generation 的 `whenReady` waiter 以 `VAULT_SUPERSEDED` reject；新 waiter 等新 generation。
- `dispose()` 先 abort，再关闭 watcher，再等待写队列（有上限），最后 `domain.close()`。

### 11.3 更新队列

```ts
private queue: Promise<void> = Promise.resolve()

private enqueue(task: () => Promise<void>): Promise<void> {
  const next = this.queue.then(task, task)
  this.queue = next.catch((error) => {
    this.recordError(error)
  })
  return next
}
```

- 所有提交串行化；解析可以有限并发，但“更新内存 + 持久化 + 发事件”必须在同一队列槽内。
- `whenSettled()` 只等待当前队列快照，不主动扫描；不要从队列任务内部调用它。
- 同一路径的重复 refresh 合并；最多保留一个 pending 请求。
- 批次大小上限（例如 200 个文件）避免一次事件过大；超出则拆成多个 revision。

### 11.4 watcher 生命周期

`ctx.fs.watch` 观察的是**一个目录的直接子项**，不是递归监听。因此：

- `watchMode: 'directories'`：为每个已索引目录建立 watcher；目录数超过 `maxDirectoryWatchers` 时不要部分监听，整体降级为 `poll`，避免“有些目录实时、有些目录不实时”的隐性不一致。
- `auto`：目录数 ≤ 限额用 directories，否则 poll。
- `poll`：按 `pollIntervalMs` 递归扫描文件树，只比较 `sourceVersion + size`；不解析未变文件。
- `off`：只接受显式 `refresh()`。
- watcher 回调只有“变了/出错”信号，没有路径；收到后在 debounce 窗口内重列该目录，做直接子项 diff。
- 新目录出现时补 watcher；目录删除时关闭 watcher；watcher 初始化失败则关闭全部并降级 poll，发一次 warning，不反复刷错误。
- 所有 watcher 用同一个 generation `AbortSignal`；卸载/切换路径时全部关闭。

### 11.5 事件与队列的边界

- 事件在队列任务内、提交之后同步发出；监听器不能反向调用 `whenSettled()`。
- 监听器抛错不应破坏索引；`emit` 外层应 catch 并 `logger.warn`，但不要在监听器里做重活。
- 消费者要刷新反链时，用 `queueMicrotask`/`setTimeout(0)` 或自己的异步队列，避免阻塞提交。

---

## 12. 性能与资源预算

### 12.1 目标（不是硬承诺）

| 场景 | 目标 |
| --- | --- |
| 10k 文件 / 100k 链接，首次索引 | < 20 s（SSD，单核） |
| 单文件修改后的增量提交 | < 200 ms（不含超大文件） |
| 冷启动恢复 10k 文件 | < 3 s（不重新解析） |
| 常驻内存 | < 250 MB（10 万链接量级） |
| 设置页修改路径后的反馈 | 立即显示 opening/error，不阻塞 UI |

超过目标时先量测：扫描、解析、链接解析、存储写入分别耗时，再决定是否引入 worker。

### 12.2 并发与让步

- `listDir`/`stat` 并发 4–8；解析并发 4；存储写入串行或小并发。
- 每处理 32–64 个文件 `await new Promise(r => setImmediate(r))`，避免阻塞 Host 的其他任务。
- 大批次拆分为多个 revision，每个 revision 的事件 payload 有上限。
- 不要在解析器里做同步全文件正则扫描；用 AST 一次遍历。
- 大文件/大目录先看 `size`/`maxFiles`，不要先读后拒。

### 12.3 查询与分页

- `listFiles` 默认 200，最大 1000；`nextCursor` 是不透明字符串（generation + revision + last path）。
- 如果查询期间 revision 变化，cursor 失效返回 `VAULT_CURSOR_STALE`；消费者重新从第一页读。
- `getBacklinks` 返回副本/冻结数组；反链特别多的文件由消费者自行分页，不要一次渲染几千条。
- `getTags` 返回排序去重数组；标签数量大时消费者仍应虚拟化。

### 12.4 存储后端

- 默认 `json` 后端适合中小 Vault；大 Vault 建议在 profile 中把 storage domain 路由到 sqlite 后端。
- `per-record` 布局避免每次写整个 unit；但仍应控制写入频率，不要每个 stat 都写。
- 如果存储写入成为瓶颈，先合并批次，再考虑后端；不要绕过 `storageDomain` 自建 WAL。

---

## 13. 安全与隐私

### 13.1 信任模型

DSH Host 插件是可信 JavaScript，`ctx.vaultIndex` 不是安全沙箱。服务边界用于**避免误用和契约漂移**，不能阻止恶意插件读取服务返回的数据。

因此：

- 不把“其他插件只能读 metadata”当成安全承诺；frontmatter 可能包含敏感信息。
- 不在日志/事件里输出正文、frontmatter 全文或绝对路径列表。
- 设置页可以显示 `activePath`；普通查询只返回 Vault 相对路径。

### 13.2 路径与符号链接

- 所有对外路径先做 Vault 相对路径校验；拒绝 `..`、绝对路径、`\0`。
- 扫描每个子项用 `ctx.fs.contains(root, child.target)` 防止符号链接逃逸。
- 根目录本身是用户选择的路径；解析/固定 realpath 后再开始扫描。
- 不写 Vault，因此不涉及 `workspace-write` 的写围栏；如果未来增加写 API，必须显式使用 `SandboxExecutionPolicy` 和 `FsWriteIntent`。

### 13.3 解析安全

- YAML：核心 schema、无自定义 tag、限制 alias 数量/深度、限制 frontmatter 大小；解析失败 fail-soft。
- Markdown：不执行 HTML，不渲染；只提取文本/AST 数据。
- 链接：URL decode 后做包含检查；不把 `file://` 或 `javascript:` 当内部链接。
- 正则：标签匹配使用有界字符类；不要用可能回溯爆炸的表达式。
- 文件大小/数量/总链接数均有上限；超过上限报错，不静默截断。
- 存储记录加载时重新校验路径和 JSON 结构；不信任持久化数据。

### 13.4 隐私

- frontmatter 原样进入 `VaultMetadata`；如果用户可能存密钥，建议提供 `redactKeys` 配置（默认空，避免意外丢数据），并在 README 说明“Vault 不是密钥库”。
- 事件只带路径/计数/错误码，不带正文。
- 日志用 `ctx.logger`，错误 message 截断；不要打印 `cause` 的完整堆栈到用户可见 UI。
- 客户端状态卡片只请求聚合状态，不请求笔记内容。

---

## 14. 测试与验收

### 14.1 测试金字塔

| 层级 | 内容 |
| --- | --- |
| 单元 | 路径归一化、排除规则、frontmatter、标签、wiki/Markdown 链接、代码块排除、解析优先级、歧义 |
| 单元 | `isUnchanged`、批次拆分、revision/generation、事件 payload 形状 |
| 集成 | 临时目录 + 真实 `ctx.fs`/storage domain：首次索引、重启恢复、增量增删改、路径切换 |
| 契约 | 其他插件 `inject: ['vaultIndex']` 的消费示例；service 消失时消费者卸载；事件顺序 |
| 浏览器 | 仅当实现设置卡片时：表单保存、路径错误、状态刷新、无重复轮询 |
| 性能 | 10k 文件/100k 链接的冷启动、增量、内存；用脚本生成 fixture，不提交大文件 |
| 安全 | 符号链接逃逸、超大文件、恶意 YAML alias、路径穿越、权限拒绝、损坏 storage record |

### 14.2 必测场景

1. 未配置路径：插件可加载，status `unconfigured`，`whenReady` 以 `VAULT_NOT_CONFIGURED` reject。
2. 配置有效路径：首次 `ready`；`getMetadata`/`getBacklinks` 返回数据。
3. 修改一个文件：只重解析该文件；`changed` 包含该路径；反链变化时 `resolved.targets` 包含目标。
4. 新增文件：原本 missing 的链接变成 resolved；来源出现在 `resolved.sources`。
5. 删除文件：记录移除；引用它的来源变 unresolved；反链目标清理。
6. 重命名/移动：旧路径移除、新路径加入；不修改源文件；消费者能根据事件刷新。
7. 修改 alias：引用该 alias 的来源重新解析，相关 target 出现在 `resolved.targets`。
8. 重启：不重复解析未变文件；`revision` 继续；损坏记录被跳过并记录 warning。
9. parserVersion 升级：所有 note 重解析；附件不重读正文。
10. 路径切换：旧 generation 事件被忽略；新 `ready`；旧缓存可按路径复用。
11. 路径无效：旧索引继续服务，`configError` 可见；修复后切换。
12. 存储失败：启动失败明确；运行中降级并重试；不丢内存索引。
13. 超过 maxFiles / maxNoteBytes：明确错误；不发布半份索引。
14. 符号链接指向 Vault 外部：跳过；不读取目标。
15. 恶意 frontmatter：不执行代码、不因 alias 爆炸卡死；记录解析错误。

### 14.3 验收命令（示意）

```sh
pnpm typecheck
pnpm build
node scripts/verify.mjs
dsh --profile scratch --dump-config
dsh plugin --profile scratch add ./dsh-vault-index
# 用独立 profile 启动，避免影响正在运行的实例
```

`--dump-config` 中应出现 `vault-index` 行；安装后设置路径，确认 `ctx.vaultIndex` 可被探针插件注入。

---

## 15. 实施里程碑

| 阶段 | 交付 | 验收 |
| --- | --- | --- |
| M0 | 包骨架、Config、Service 注册、status、`whenReady` | 插件可安装；未配置路径不崩；设置页可见 |
| M1 | 递归扫描、Markdown 解析、文件级 metadata | 小 Vault 首次 `ready`；metadata 正确 |
| M2 | storage domain、加载/保存、重启恢复 | 未变文件不重解析；损坏记录可跳过 |
| M3 | 链接解析、反链、`changed`/`resolved` 事件 | 新增/删除/改别名后反链正确 |
| M4 | watcher/轮询、增量批次、路径切换 | 修改文件后 1 个 debounce 窗口内更新；切路径无旧事件 |
| M5 | 性能/安全测试、README、消费者示例 | 10k 文件达标；无 Vault 写入；错误码稳定 |
| M6（可选） | 状态卡片、模型工具、全文搜索消费者 | 作为独立消费者/包，不污染核心服务 |

---

## 16. 关键决策与备选方案

| 决策 | 选择 | 备选 | 理由 |
| --- | --- | --- | --- |
| 一个服务还是 vault + index 两个服务 | 一个 `vaultIndex` | 拆 `vault`/`index` | 首版只读，索引就是产品；拆分增加依赖与跨服务一致性成本 |
| 持久化 | `ctx.storageDomain` | 自定义 JSON / Vault 内文件 | schema、版本、损坏处理、后端替换都由 DSH 提供 |
| 反链持久化 | 不持久化，加载时重算 | 持久化 backlinks 表 | 反链依赖全库，持久化会引入跨记录不一致 |
| 文件变化检测 | `FsVersion + size` | mtime / 每次哈希 | `ctx.fs` 不暴露 mtime；哈希太贵，按需校验 |
| 监听 | 目录 watcher 或轮询，按目录数选择 | 递归 watcher | `ctx.fs.watch` 只观察直接子项；不能假设递归 |
| 设置页 | DSH Config 表单 | 自建 React 设置页 | 避免第二套配置持久化；原生表单已满足路径输入 |
| 文件解析范围 | Markdown 深度解析；其他文件 stat/轻量解析 | 所有文件都读内容 | 控制成本与攻击面；扩展点留在包内 |
| 客户端 | 首版 host-only | 先做 UI 面板 | 服务与事件先稳定；UI 是可替代消费者 |
| Worker | 首版不用 | 冷启动 worker 池 | 先量测；异步分批通常够用，worker 增加构建/取消复杂度 |

### 16.1 待决问题

1. 是否需要“多个 Vault 同时服务”？当前一个 service 一个活动 Vault；多 Vault 需要多个隔离实例或 `vaultIndex` 内的 registry，建议等真实需求。
2. 是否需要暴露原始正文读取？当前只暴露 metadata/links；正文读取应由文件工具或独立服务负责，避免绕开权限/大小限制。
3. 是否需要模型工具？建议独立消费者包 `dsh-vault-index-tool`，把“检索结果如何给模型”与“索引如何构建”分开。
4. 是否需要 anchor 存在性校验？首版只记录；等标题 anchor 的消费方出现再做，避免把链接误判为 broken。
5. 设置卡片是否使用 `plugins.detail.section`？取决于目标 DSH 版本的 slot 稳定性；没有稳定契约就不做。

---

## 17. 参考资料

### cnote 内部

- [项目架构与功能开发指南](architecture.md)
- [插件开发规范（API 1）](plugin-development.md)
- [Cnote × DSH 插件化改造设计](dsh-plugin-design.md)
- [Vault 实现](../src/vault/vault.ts)
- [MetadataCache 实现](../src/metadata/metadataCache.ts)
- [元数据解析器](../src/metadata/metadataParser.ts)
- [链接解析与 outLinks](../src/lib/cm6/outLinksField.ts)

### DSH 官方文档

- [插件与生命周期](https://deepseek-harness.github.io/deepseek-harness/develop/framework/)
- [服务与依赖](https://deepseek-harness.github.io/deepseek-harness/develop/framework/service)
- [事件系统](https://deepseek-harness.github.io/deepseek-harness/develop/framework/events)
- [插件配置](https://deepseek-harness.github.io/deepseek-harness/develop/basic/config)
- [打包与安装插件](https://deepseek-harness.github.io/deepseek-harness/develop/basic/publish)
- [插件配置表单](https://deepseek-harness.github.io/deepseek-harness/reference/subsystems/settings)
- [新增设置页](https://deepseek-harness.github.io/deepseek-harness/reference/cookbook/adding-a-settings-card)
- [文件系统](https://deepseek-harness.github.io/deepseek-harness/reference/subsystems/filesystem)
- [存储](https://deepseek-harness.github.io/deepseek-harness/reference/subsystems/storage)
- [客户端 Slots](https://deepseek-harness.github.io/deepseek-harness/reference/subsystems/slots)
- [客户端模块](https://deepseek-harness.github.io/deepseek-harness/reference/subsystems/client-modules)
- [Web Client 架构](https://deepseek-harness.github.io/deepseek-harness/reference/subsystems/web-client)
