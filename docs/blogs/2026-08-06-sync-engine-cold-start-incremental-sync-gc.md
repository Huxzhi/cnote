# 为知识库设计同步引擎：冷启动、增量同步与 GC

> 本文记录 Cnote 同步引擎的目标架构。它面向本地文件系统、WebDAV、GitHub 等不同后端，同时解决普通文件同步没有覆盖的问题：新设备快速启动、metadata 索引发布、离线修改、三方冲突以及不可变索引文件的垃圾回收。

## 问题不是“把文件复制到另一台设备”

普通文件同步主要关心：

```text
本地文件和远端文件是否相同？
如果不同，应该上传、下载还是产生冲突？
```

知识管理软件还需要在文件正文之外维护大量派生数据：

- 文件目录和文件状态；
- frontmatter、标签和别名；
- 标题、块、列表和任务；
- 双链、未解析链接和 backlinks；
- 日历事件、提醒事项和搜索索引。

如果新设备第一次启动必须下载并解析全部 Markdown，文件数量达到几千甚至几万后，
“打开知识库”和“真正可用”之间会出现明显空白。因此同步引擎实际上有两条数据通道：

```text
文件通道：同步 Markdown、图片、PDF 等源文件
索引通道：同步可重建的冷启动物化索引
```

文件是事实来源，索引是可以丢弃并重新生成的加速层。两者不能混为一谈，也不能各自
独立发布到互不一致的状态。

## 四层数据模型

目标架构分为四层：

```mermaid
flowchart TD
    A["源文件<br/>Markdown / 图片 / PDF"] --> B["Vault<br/>统一文件访问接口"]
    B --> C["IndexedDB<br/>设备本地记录与同步状态"]
    C --> D["SyncEngine<br/>三方比较、传输与发布"]
    D --> E[".cnote/index<br/>远端 checkpoint + delta + HEAD"]
    E --> F["新设备冷启动"]
    F --> C
```

### 第一层：统一 Vault

上层代码不直接判断当前后端是本地目录、WebDAV 还是 GitHub，而是依赖统一的
`Vault` 接口：

```ts
interface Vault {
  scanAll(): Promise<VaultEntry[]>
  stat(path: string): Promise<FileStat | null>
  read(path: string): Promise<string>
  readBinary(path: string): Promise<Uint8Array>
  write(path: string, content: string): Promise<void>
  writeBinary(path: string, content: Uint8Array): Promise<void>
  remove(path: string): Promise<void>
}
```

不同后端提供不同的快速变化标记：

```text
本地文件：mtime + size
WebDAV：ETag / sourceRevision
GitHub：blob SHA
```

这些标记用于避免无意义的内容下载，但最终需要强一致性时，仍然以文件正文的
`contentHash` 为准。

### 第二层：IndexedDB 设备记录

IndexedDB 是设备本地的最终缓存，不需要定期导出成一个完整 JSON。推荐使用
`path` 作为当前记录的主键：

```ts
interface VaultRecord {
  vaultKey: string
  path: string
  name: string
  kind: 'file' | 'folder'

  mtime: number
  size: number
  sourceRevision?: string

  // 文件正文的 SHA-256
  contentHash?: string

  // Markdown 文件的物化解析结果
  metadata?: {
    frontmatter: Record<string, unknown>
    aliases: string[]
    links: WikiLinkInfo[]
    tags: string[]
    lists: ListItem[]
  }

  // 每次有效本地变化递增
  localRevision: number

  // 对全部可同步索引字段规范化计算
  recordHash: string
}
```

需要区分四种 hash：

| 名称           | 含义                            | 用途                             |
| -------------- | ------------------------------- | -------------------------------- |
| `contentHash`  | 文件正文 hash                   | 内容校验、文件冲突、避免重复解析 |
| `recordHash`   | path 对应索引记录的 hash        | 判断 metadata/stat 是否需要发布  |
| `documentHash` | checkpoint 或 delta 文件的 hash | 不可变文件寻址和完整性校验       |
| `headHash`     | HEAD 内容的 hash                | 确认远端发布基线                 |

在 metadata 几乎与 path 一一对应、重复内容很少的知识库中，没有必要强制采用
`path → contentHash → metadata` 的物理分表。可以让 path 拥有当前 metadata，
同时保留 `contentHash` 作为内容代次标记。

运行时职责仍然分开：

```text
VaultIndex：文件目录和文件状态的唯一事实来源
MetadataCache：双链、标签、任务和查询索引
VaultRecordStore：二者共享的持久化记录
```

合并的是持久化边界，不是把所有领域逻辑塞进一个类。

### 第三层：每个同步目标的基线

远端状态属于同步目标，不能直接写进通用的 `VaultRecord`。一个 Vault 未来可能同时
连接 WebDAV 和 GitHub，它们的进度不同。

整体远端状态：

```text
sync-targets：[vaultKey, targetKey]
```

```ts
interface SyncTargetState {
  vaultKey: string
  targetKey: string
  baseHeadHash: string
  baseGeneration: number
  remoteHeadEtag?: string
  lastSyncAt: number
}
```

逐路径三方同步基线：

```text
sync-base-records：[vaultKey, targetKey, path]
```

```ts
interface SyncBaseRecord {
  vaultKey: string
  targetKey: string
  path: string
  baseRecordHash?: string
  baseContentHash?: string
  remoteRevision?: string
}
```

`baseHeadHash` 只保存一次。不要给每条文件记录重复写当前 HEAD，否则每次发布都会
为了更新 HEAD 标记而重写所有记录。

### 第四层：持久化 Outbox

同步引擎必须知道哪些路径发生了变化。只用内存中的 `Set<string>` 不够，因为浏览器
崩溃或者应用关闭后，待发布状态会丢失。

推荐使用：

```text
sync-outbox：[vaultKey, targetKey, path]
```

```ts
interface SyncOutboxRecord {
  vaultKey: string
  targetKey: string
  path: string
  operation: 'set' | 'remove'
  localRevision: number
  recordHash?: string
  previousPath?: string
  changedAt: number
}
```

Outbox 使用 path 作为主键，而不是把每次编辑追加成一条永不合并的日志。同一篇
Markdown 连续保存一百次，最终只保留最新状态：

```text
A.md revision 10
A.md revision 11
A.md revision 12

最终 Outbox：
A.md → set revision 12
```

这可以避免“修改十个字就产生一个远端 metadata 对象”的问题。需要完整审计历史时，
可以在 Outbox 之外增加 OperationJournal，但发布队列本身应当可合并。

## 冷启动：先可用，再验证

冷启动分为同设备启动和新设备启动。

### 同设备启动

同一设备再次打开 Vault 时：

```text
1. 从 IndexedDB 恢复 VaultRecord
2. 立即建立 VaultIndex
3. FileTree 订阅 VaultIndex 并显示目录
4. 从记录中的 metadata 恢复双链、任务和提醒
5. 后台扫描文件系统
6. 使用 mtime + size 或 sourceRevision 增量校验
7. 通过事件修正发生变化的目录和 metadata
```

FileTree 不维护第二套目录加载状态。`VaultIndex` 始终是唯一事实来源，恢复快照和
后台扫描只是更新它的两种方式。

### 新设备启动

新设备没有 IndexedDB，需要先读取远端便携索引：

```text
.cnote/index/
  HEAD.json
  checkpoints/
    <documentHash>.json.gz
  deltas/
    <documentHash>.json.gz
```

启动流程：

```text
1. 下载 HEAD.json
2. 下载 HEAD 指定的一个 checkpoint
3. 只下载该 checkpoint 之后的 delta
4. 验证每个文档的 SHA-256
5. 应用 delta，得到当前 path → VaultRecord 快照
6. 写入 IndexedDB
7. 显示目录、双链、任务和提醒
8. 后台按需下载正文并校验索引
```

不需要下载 HEAD 之前的所有 checkpoint。HEAD 明确指定当前可信 checkpoint 和
后续 delta 链：

```ts
interface PortableHead {
  generation: number
  checkpoint: string
  deltas: string[]
}
```

checkpoint 是完整快照，delta 是它之后的增量。旧 checkpoint 只服务历史保留和
并发中的旧客户端，不参与正常冷启动。

### 索引不可信时怎么办

所有远端索引都必须进行结构和 hash 校验：

```text
HEAD 格式错误
checkpoint hash 不匹配
delta parent 断裂
记录字段不符合规则
```

出现任何一种情况，都应丢弃对应缓存并从源文件重建。索引只是加速层，不能反过来
污染事实来源。

## 本地变化：记录和 Outbox 原子提交

一次文件变化的处理流程：

```mermaid
sequenceDiagram
    participant V as Vault
    participant I as VaultIndex
    participant M as MetadataParser
    participant D as IndexedDB
    participant S as SyncEngine

    V->>I: create / modify / rename / delete
    I->>I: 检查 stat 或 sourceRevision
    I->>V: 必要时读取正文
    I->>I: 计算 contentHash
    I->>M: Markdown 解析
    M-->>I: metadata
    I->>I: 计算 recordHash 和 localRevision
    I->>D: 原子更新 VaultRecord + Outbox
    D-->>S: dirty event
```

关键约束是：

```text
更新 VaultRecord
更新 SyncOutbox
```

必须位于同一个 IndexedDB 事务中。这样不会发生“本地缓存已经更新，但待同步标记因
崩溃而丢失”。

解析是异步的，因此提交前还要验证文件身份：

```ts
const expected = await vault.stat(path)
const content = await vault.read(path)
const contentHash = await hash(content)
const metadata = await parse(content)
const current = await vault.stat(path)

if (!sameIdentity(expected, current)) {
  // 文件在读取或解析期间再次变化，放弃旧结果并重试
  return
}
```

`contentHash` 在这里不仅用于同步，也充当解析结果的内容代次标记。

## 增量发布：只处理 Outbox

有了持久化 Outbox，发布 delta 不再需要读取并比较几千条旧记录。

```text
1. 读取 SyncTargetState
2. 下载远端 HEAD
3. 确认远端 HEAD 仍等于 baseHeadHash
4. 读取该 target 的 Outbox
5. 根据 dirty path 读取当前 VaultRecord
6. 构造一个小 delta
7. 上传不可变 delta
8. 条件更新 HEAD
9. 成功后确认 Outbox 和同步基线
```

delta 示例：

```json
{
  "kind": "delta",
  "generation": 43,
  "parent": "previous-document-hash",
  "changes": [
    {
      "type": "set",
      "path": "Notes/A.md",
      "value": {
        "contentHash": "content-sha256",
        "recordHash": "record-sha256",
        "metadata": {
          "tags": ["sync"],
          "aliases": [],
          "links": [],
          "lists": []
        }
      }
    },
    {
      "type": "remove",
      "path": "Notes/Old.md"
    }
  ]
}
```

复杂度从：

```text
O(Vault 全部记录)
```

降低为：

```text
O(本批发生变化的路径)
```

### 发布期间文件再次变化

发布 revision 12 时，用户可能已经把同一文件修改到 revision 13。成功后不能无条件
删除 Outbox，必须进行条件确认：

```ts
const pending = await outbox.get(path)

if (pending.localRevision === published.localRevision) {
  await outbox.delete(path)
}
```

如果 revision 已变化，保留 Outbox，下一批继续发布最新状态。

### 发布频率

本地保存和远端发布应当分离：

```text
本地保存：尽快，保证内容安全
IndexedDB 更新：15～30 秒防抖或空闲执行
远端 delta：30～120 秒批量发布
应用退到后台：尝试 flush
用户点击同步：立即 flush
```

网络失败不影响本地编辑。失败的 Outbox 保留，使用指数退避重试。

## HEAD 是唯一发布点

checkpoint 和 delta 都是不可变、按内容 hash 命名的文件。上传这些文件不会改变其他
客户端看到的状态。只有 HEAD 是可变发布点：

```text
上传 checkpoint/delta
        ↓
校验远端已经存在
        ↓
原子或条件更新 HEAD
```

WebDAV 应使用 ETag：

```http
PUT /.cnote/index/HEAD.json
If-Match: "<previous-etag>"
```

GitHub 可以使用旧 blob SHA 或旧 commit SHA 作为条件。支持原子 rename 的本地文件
系统可以先写临时文件，再 rename 替换 HEAD。

如果条件更新失败，说明另一台设备先发布了新 HEAD：

```text
不要删除 Outbox
不要覆盖远端 HEAD
拉取远端新增 delta
进行三方合并
重新生成 delta
再次尝试发布
```

WebDAV 解决的是远端存储、目录遍历、文件传输和条件写入能力。它不会自动解决知识库
的冲突、基线、Outbox 和 metadata 一致性，这些仍然属于 SyncEngine。

## 远端 HEAD 已更新：三方合并

同步的三方状态是：

```text
base：上次成功同步时双方一致的状态
local：当前 VaultRecord
remote：最新远端 HEAD 表示的状态
```

逐路径决策：

| Base | Local | Remote | 结果           |
| ---- | ----- | ------ | -------------- |
| A    | A     | B      | 接受远端       |
| A    | B     | A      | 发布本地       |
| A    | B     | B      | 已收敛         |
| A    | B     | C      | 冲突           |
| A    | 删除  | A      | 发布删除       |
| A    | 删除  | B      | 删除与修改冲突 |

如果本地保存的 `baseHeadHash` 仍在远端 delta 链上，只需下载它之后的 delta，不必
重新下载 checkpoint。

如果远端已经执行 checkpoint 合并和 GC，旧 base 不再可达，则退化为：

```text
下载最新 checkpoint
应用最新 delta
使用 sync-base-records 做逐路径三方比较
```

同步完成后，只更新本次变化路径的 `sync-base-records`，再把
`sync-targets.baseHeadHash` 指向新 HEAD。

## checkpoint：控制 delta 链长度

delta 不能无限增长。可以在以下任一条件满足时生成新 checkpoint：

- delta 数量达到 64；
- delta 总压缩大小超过 checkpoint 的 30%；
- 单次变化超过总记录数的 30%；
- 用户主动执行索引整理；
- 设备空闲、充电并处于非计费网络。

生成 checkpoint 不是覆盖旧文件：

```text
1. 基于当前逻辑状态生成完整 checkpoint
2. gzip 压缩
3. 计算 documentHash
4. 写入 checkpoints/<documentHash>.json.gz
5. 更新 HEAD，使 deltas 重新为空
```

旧 checkpoint 和 delta 暂时保留，随后由 GC 清理。

## GC：只删除不可达对象

不可变发布避免了覆盖损坏，但会不断积累旧 checkpoint 和 delta。因此 GC 必须使用
“标记—清除”，不能简单按文件时间删除。

### 远端索引 GC

首先确定保留根：

```text
当前 HEAD
最近 N 个历史 HEAD（可选）
仍在冲突处理中的同步基线（可选）
历史版本和回收站引用的索引（如果启用）
```

然后执行：

```mermaid
flowchart LR
    A["读取并固定当前 HEAD"] --> B["标记 checkpoint"]
    B --> C["标记 delta 链"]
    C --> D["加入历史/回收站保留根"]
    D --> E["遍历 .cnote/index 文件列表"]
    E --> F["删除未标记且超过宽限期的对象"]
    F --> G["重新读取 HEAD，确认发布点未意外变化"]
```

删除条件应同时满足：

```text
对象不被任何保留根引用
对象创建时间早于 GC 宽限期
对象不属于本轮 GC 开始后产生的新 generation
```

建议宽限期至少 24 小时。WebDAV 遍历延迟和多设备离线都可能让“刚刚不可达”的文件
仍被某台设备短暂使用。

### 并发安全

GC 开始时记录：

```text
gcStartHeadHash
gcStartGeneration
```

在真正删除前重新读取 HEAD。若 HEAD 已变化：

- 新 HEAD 可达的对象必须重新标记；
- 或者直接中止本轮 GC，稍后重试。

GC 永远不能删除本轮开始后创建的未知对象。更严格的实现可以使用 WebDAV lock 或
`.cnote/index/GC-LEASE`，但“generation 边界 + 宽限期 + 删除前重新检查”已经可以
覆盖大部分个人知识库场景。

### IndexedDB GC

本地 GC 包括：

- 删除不再属于当前 Vault 的无效记录；
- 清理结构校验失败的缓存并重新生成；
- 删除已经成功确认且 revision 未变化的 Outbox；
- 清理已移除同步目标对应的 base records；
- 如果仍采用 hash 寻址 metadata，删除没有任何 path 引用的 contentHash。

当 metadata 已经合并进 path 记录后，不再需要为每次编辑产生的旧 contentHash
单独做 metadata GC；远端 checkpoint/delta 仍需要可达性 GC。

### 文件历史与回收站不是缓存 GC

源文件历史、回收站和同步索引是三种不同生命周期：

```text
索引对象：可重建，按可达性和宽限期清理
文件历史：用户数据，按保留策略清理
回收站：用户可恢复数据，按时间或容量清理
```

GC 不能因为某个文件不在当前 VaultIndex 中，就直接删除其历史版本或回收站内容。

## 故障恢复原则

同步引擎应始终维持以下不变量：

1. 源文件永远是事实来源。
2. IndexedDB 损坏时可以删除并重建。
3. checkpoint 和 delta 写入后不可修改。
4. HEAD 更新成功之前，远端新对象不可见但无害。
5. HEAD 条件更新失败时不确认 Outbox。
6. Outbox 只有在 revision 与已发布版本一致时才能删除。
7. 远端 HEAD 无法验证时，不能用它覆盖本地文件。
8. 冲突必须保留双方内容，不能静默 last-write-wins。

这些约束让应用可以在任意一步崩溃后继续工作：

```text
多出不可达 delta → 后续 GC
上传完成但 HEAD 未更新 → 远端仍保持旧状态
HEAD 已更新但本地未确认 → 下次发现双方已收敛，再确认 Outbox
本地 IndexedDB 丢失 → 从远端 checkpoint/delta 或源文件重建
```

## 推荐实施顺序

第一阶段，先把设备状态做正确：

1. 统一 `VaultRecordStore`；
2. 为记录增加 `localRevision` 和 `recordHash`；
3. 在同一事务中写 `VaultRecord + SyncOutbox`；
4. 将内存 dirty set 降级为 UI 快照，持久化 Outbox 才是事实来源。

第二阶段，实现真正增量发布：

1. 拆分 `sync-targets` 和逐路径 `sync-base-records`；
2. 让发布接口接收 changes，而不是完整 files/metadata 数组；
3. 根据 Outbox 直接生成 delta；
4. 成功后按 revision 条件确认 Outbox。

第三阶段，接入远端一致性：

1. WebDAV 批量遍历和 ETag；
2. `If-Match` 条件更新 HEAD；
3. 远端 HEAD 前进后的增量拉取；
4. 三方冲突、删除冲突和重命名处理。

第四阶段，完善长期维护：

1. gzip checkpoint/delta；
2. checkpoint 合并策略；
3. 远端 mark-and-sweep GC；
4. 历史版本、回收站和容量策略；
5. 同步日志、失败重试和可观测性。

## 结语

一个可靠的知识库同步引擎，不应该把每次编辑直接翻译成远端 commit，也不应该每次
同步都重新比较整个数据库。

更合适的模型是：

```text
源文件提供事实
IndexedDB 提供设备级快速状态
Outbox 合并高频本地变化
sync-base 提供三方比较基线
checkpoint 提供新设备冷启动
delta 提供低成本增量发布
HEAD 提供唯一可信发布点
GC 清理所有不可达的不可变对象
```

这样既能让应用在几百毫秒内恢复目录和 metadata，又能把一次同步的工作量限制在
真正发生变化的路径上；即使网络中断、应用崩溃或者多台设备同时修改，也不会把临时
缓存问题升级成用户文件丢失。
