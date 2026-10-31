# Cnote × DSH 插件化改造设计

本文是把 cnote 从「浏览器笔记应用」改造成「DSH 里的 cnote 超级应用」的拆分与落地方案。结论先行：**不要整体搬迁，按能力域拆成宿主服务 + 工具 +（可选）界面插件；Vault 只保留语义，文件读写全部换成 DSH 的 `ctx.fs`。**

## 0. 结论摘要

| 决策 | 结论 |
| --- | --- |
| 拆分粒度 | 5 个宿主插件（vault / index / journal / capture / agent-tools），1 个 npm 包，多入口 |
| Vault | 重写为约 300–500 行的适配服务，不迁移 `adapters/`、OPFS、同步 |
| 文件读写 | 读 → `ctx.fs.readText`；写 → `ctx.fs.writeText` + `FsVersion` 版本守卫 |
| 日记轨迹 | 订阅 `session/event`，在 `turn/end` 把「提问 + 回答 + 可选试错过程」写入当天日记 |
| 知识检索 | 自建轻量索引（标题/标签/双链/任务），工具面控制在 4–5 个 |
| 界面 | 先复用 DSH 现有聊天 + 右侧文件树/预览；需要完整 cnote 编辑体验时再上客户端插件 |
| 最大缺口 | `ctx.fs` 契约**没有** mkdir / rename / delete，cnote 的 FileManager 需要重新设计 |

## 1. cnote 现有能力盘点

按代码规模与依赖划分（`src/` 共约 186 个 TS 文件、3.3 万行）：

| 能力域 | 代表文件 | 规模 | 迁移结论 |
| --- | --- | --- | --- |
| 文件访问 | `vault/vault.ts`、`vault/adapters/*` | ~2600 行 | **重写**为 DSH 适配层，删除 local/OPFS 实现 |
| 元数据索引 | `metadata/metadataCache.ts`、`cache/*`、`metadataParser.ts` | ~2200 行 | 保留解析层，去掉 worker/归档，改宿主服务 |
| 工作区/布局 | `workspace/workspace.ts`、`layout.ts` | ~1800 行 | **不迁移**，交给 DSH 的槽位与面板 |
| 编辑器 | `plugins/core/editor/cm6/*` | ~4500 行 | 后置；先复用 DSH 预览，必要时单独抽包 |
| 插件运行时 | `plugins/plugins.ts`、`context.ts`、`runtimeLoader.ts` | ~700 行 | **删除**，换成 Cordis 插件与 bundle |
| 业务插件 | tasks / projects / calendar / tags / bases / graph … | ~4000 行 | 逐个映射为「服务 + 工具 + 可选视图」 |
| 同步 | `plugins/core/sync/*` | ~1000 行 | **不迁移**，工作区交给 git / DSH 会话 |
| 设置/主题 | `settings/*`、`theme.ts` | ~2000 行 | 配置改为插件 Config；主题用 DSH token |

结论：真正能当「服务」复用的是**文件语义、解析索引、日记规则、查询**；UI 与编辑器是另一个量级，必须后置。

## 2. DSH 已有的底座

| cnote 概念 | DSH 对应物 | 关键差异 |
| --- | --- | --- |
| Vault | `ctx.fs`（seam）+ 工作区目录 | 无 mkdir/rename/delete；watch 非递归 |
| VaultAdapter | `dsh-fs-local` / `dsh-fs-sandbox` | 有沙箱模式与版本守卫 |
| `expectedContentHash` | `FsVersion`（inode+size+nmtime+ctime） | 语义更接近「版本」而非「内容哈希」 |
| MetadataCache | 无，需要自建 | 可用 `storage-domain` / SQLite 持久化 |
| Workspace / Leaf / 分屏 | Client Slot（`main`、`sidebar.panellist`、右栏） | React 槽位，不是命令式布局 |
| Commands | `ctx.commands`（人类斜杠命令）/ `ctx.tools`（模型工具） | 两类入口要分开注册 |
| 插件 manifest/权限 | Cordis 插件 + `inject` + Config | 没有运行期动态插件沙箱 |
| `data.json` | 插件 Config / `storage` 域 | 配置按作用域存放 |
| OPFS / 远端文件 | 不在 `ctx.fs` 契约内 | 需要自建 fs provider 才能保留 |
| 同步插件 | 工作区 + git | 不再重复造同步 |

另外三个直接可用的东西，先别重复实现：

- **文件树与文档预览**：右侧栏已有 `sidebar-files` 与 `sidebar-documentpreview`，打开 vault 当工作区即可浏览 Markdown。
- **@ 文件引用**：`file-reference-local` 已经把工作区文件接进 `@` 候选。
- **会话检索**：`session-query-sqlite` + `tool-session-query` 已能搜历史问答；日记是「投影」，不是第二套检索。

## 3. 拆分原则

1. **环境不搬**：路径、权限、沙箱、文件监听都归 DSH；cnote 不再持有「适配器」概念。
2. **数据能力下沉，界面后置**：索引、日记、查询先做服务与工具，UI 永远是可选的消费者。
3. **一个 vault = 一个工作区（或工作区子目录）**：会话按自己的 cwd 向上找 `.cnote/` 标记定位 vault；跨工作区共享一个库需要显式配置。
4. **写路径单一**：所有写入经过 Vault 服务；工具、界面、捕获器都不直接调 `ctx.fs`。
5. **保留 cnote 的「能力 vs 界面」原则**：关闭某个面板不能破坏索引与工具。

## 4. 目标架构

```mermaid
flowchart LR
  subgraph Host["DSH Host"]
    FS[ctx.fs]
    V[cnote-vault 服务]
    I[cnote-index 服务]
    J[cnote-journal 服务]
    C[cnote-capture 监听器]
    T[cnote-tools 工具]
    FS --> V
    V --> I
    V --> J
    J --> C
    I --> T
    J --> T
    V --> T
  end
  S[session/event] --> C
  T --> M[模型]
  UI[Client 面板] -. 可选 .-> T
  UI -. Remote/文件 .-> V
```

### 包与行

一个 npm 包 `@local/dsh-cnote`，用子路径导出多个 Cordis 插件，一条 bundle patch 挂载：

| 行 id | 入口 | 宿主 | 提供服务/能力 | 依赖 | 阶段 |
| --- | --- | --- | --- | --- | --- |
| `cnote-vault` | `./vault` | Host | `ctx.cnoteVault` | `fs` | M1 |
| `cnote-index` | `./index` | Host | `ctx.cnoteIndex` | `fs`, `cnoteVault` | M3 |
| `cnote-journal` | `./journal` | Host | `ctx.cnoteJournal` | `fs`, `cnoteVault` | M2 |
| `cnote-capture` | `./capture` | Host | 无（事件消费者） | `cnoteJournal` | M2 |
| `cnote-tools` | `./agent` | Host | 5 个模型工具 + 1 段 prompt | `tools`, 上述服务 | M1/M3 |
| `cnote-ui` | `./client` | Client | 面板/视图 | Host Remote | M4（可选） |

> 先全部放 Host：工具对所有会话可见，最省事。若以后只想让「cnote 预设」的会话看到这些工具，把 `./agent` 行挪进一个 preset 的 `plugins` 列表即可，但 preset 会替换整份工具清单，需要把标准预设的工具行一并复制维护。

## 5. Vault 服务设计（最关键）

### 5.1 vault 定位

```ts
// 每个会话解析一次，按 cwd 向上找 .cnote/ 标记；config.vaultRoot 可覆盖
async function resolveVaultRoot(session: Session): Promise<string> {
  const cwd = ctx.workingDirectory.get(session)   // 会话当前目录
  if (config.vaultRoot) return config.vaultRoot
  let dir = cwd
  while (true) {
    if (await exists(join(dir, '.cnote'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return cwd                 // 没有标记就退回 cwd
    dir = parent
  }
}
```

- 多库：服务内维护 `root → Vault` 的弱缓存；工具每次按调用会话解析，天然支持「一个 DSH 里多个 cnote 库」。
- 兼容旧库：没有 `.cnote/` 的纯 Markdown 目录也能用，只是没有库级配置。

### 5.2 路径规则

沿用 cnote 的约束，但以 vault 相对路径为唯一对外形式：

- POSIX 分隔符、拒绝 `..`、拒绝绝对路径、隐藏 `.cnote/`；
- 排除规则：`.cnote/**`、`.obsidian/**`、`node_modules/**`、`dist/**`；
- 对外返回 `displayPath`（模型可读），内部只用 `FsTarget`。

### 5.3 读写与版本

| cnote | 新实现 |
| --- | --- |
| `read(path)` | `fs.resolve` → `fs.readText` |
| `write(path, text, expectedContentHash)` | `fs.stat` 取版本 → `fs.writeText(target, text, { kind: 'replaceIfVersion', version })` |
| `create` | `fs.writeText(target, text, { kind: 'createIfAbsent' })` |
| `list(path)` | `fs.listDir` |
| `scanAll` | 递归 `listDir`，并发 8，跳过排除目录 |
| `watch(path)` | `fs.watch`（只监听目录的直接子项，需要按层挂） |

三个要点：

1. **版本换成 `FsVersion`**：cnote 的 `contentHash` 用于编辑器冲突检测，DSH 用不透明版本号，语义等价甚至更强（含 ctime）。编辑器若要显示「文件已被外部修改」，捕获 `FS_STALE_VERSION` 即可。
2. **追加写**：没有 append 原语，统一读 → 拼 → 带版本写；同一路径在进程内串行化，冲突重试一次后报错。日记写入必须走这条路径。
3. **父目录**：契约没有 mkdir。实测 DSH 的 `write` 工具能自动补齐父目录，但那是工具层行为；插件直接调 `ctx.fs` 时不要假设，v1 让日记落在已存在的目录（如 `Journal/`），不要用 `YYYY/YYYY-MM-DD` 的嵌套格式。

### 5.4 目录/重命名/删除：真正的缺口

`ctx.fs` 明确不提供 delete、rename、copy、mkdir。cnote 的 FileManager（含双链改写）因此无法 1:1 搬迁。三个方案：

| 方案 | 做法 | 代价 | 建议 |
| --- | --- | --- | --- |
| A. 不做 | v1 只读 + 追加 + 新建；重命名/删除回 cnote 应用里做 | 功能缺失，但零风险 | **v1 采用** |
| B. VaultAdmin | 宿主插件用 `node:fs/promises` 实现 mkdir/rename/rm，自己做根目录校验、`.cnote` 保护、版本前置检查，再由服务改写双链 | 绕过 `ctx.fs` 沙箱语义，需要显式开关与审计 | v1.1 采用 |
| C. 子进程 | 用 `ctx.subprocess` 跑 `mv`/`rm` | 跨平台与转义麻烦，沙箱策略另说 | 不推荐 |

如果选 B，接口要收敛成 `vault.admin.rename/move/remove/mkdir`，并保证：目标必须在 vault 根内、`.cnote` 不可写、操作前带版本校验、失败必须明确报告「引用可能只改写了一半」，不能伪装成事务。

### 5.5 监听策略

`ctx.fs.watch` 只监听一个目录的直接子项，全库递归挂 watcher 在几千文件的库上不现实。建议：

- 常驻监听 `Journal/` 与 `Projects/`；
- 其余目录按需（打开的面板、刚读过的目录）短期监听；
- 索引不做实时同步，改为「按需 + mtime 增量」刷新，另提供手动「重建索引」命令。

### 5.6 配置与缓存

| 数据 | 位置 | 理由 |
| --- | --- | --- |
| 库级配置（日记目录、日期格式、模板、排除规则） | `<vault>/.cnote/settings.json` | 跟库走，换机器/换 DSH 也能用 |
| DSH 侧开关（捕获模式、工具开关） | 插件 Config | 属于设备/部署偏好 |
| 索引缓存 | `$DSH_HOME` 下的 storage 域 | 派生数据，不污染用户库 |
| 捕获幂等游标 | storage 域 | 按 session 记录已处理的 turn |

## 6. 日记与问答轨迹

### 6.1 事件源与边界

DSH 的会话日志是事件流，`session/event` 在每次提交后触发：

- `user/message`：用户输入（含附件引用，正文在 content blocks）；
- `assistant/message`：模型回复（`data.message` + `data.stream`）；
- `tool/call` / `tool/result`：试错过程与错误；
- `turn/start` / `turn/end`：一轮对话的边界。

捕获器在内存里为每个 session 维护一个「当前轮缓冲」，收到 `turn/end` 时落盘并清空。不要在 `assistant/message` 落盘——一轮可能有多次工具调用和多条 assistant 消息。

### 6.2 幂等与并发

```ts
// 每个日记文件末尾写入不可见标记，重复处理直接跳过
const marker = `<!-- dsh:session=${sessionId} turn=${turn} -->`
if (existing.includes(marker)) return
const next = `${existing.trimEnd()}\n\n${entry}\n${marker}\n`
await vault.writeVersioned(path, next, version) // FS_STALE_VERSION 时重读重试一次
```

- 同一路径用进程内 Promise 队列串行；
- 跨进程（用户同时开了 cnote 网页）靠 `FsVersion` 兜底，冲突就重读重试，绝不覆盖；
- `turn/end` 事件可能因崩溃丢失，重启后不补写——宁可漏一条，也不要重复写。

### 6.3 条目格式

```markdown
### 15:33 · 为什么 Base 查询在空库下报错

> 问：Base 表达式里 `file.tags` 在空库时为什么返回 null？

答：……（正文，可折叠过长内容）

<details><summary>试错过程（4 次工具调用）</summary>

- `grep "file.tags"` → 12 处命中
- `bash pnpm test base` → FAILED: expected [] got null
- `read src/plugins/core/bases/baseExpression.ts` → 找到空数组分支

</details>

<!-- dsh:session=s-8f3a turn=7 -->
```

设计要点：

- 标题给一个可读的「问题摘要」，优先用会话标题，没有就截取首行提问；
- 试错过程默认折叠，只保留工具名、参数摘要、成功/失败，不落完整输出；
- 正文长度上限（默认 4000 字符），超出写「…（已截断）」并给会话链接；
- 统一模板由 `journal.template` 控制，模型不自由发挥格式。

### 6.4 捕获策略

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `capture.mode` | `manual` | `off` / `manual`（命令或工具触发）/ `auto`（每轮） |
| `capture.includeReasoning` | `false` | 思考过程默认不落盘 |
| `capture.includeToolTrail` | `true` | 试错过程 |
| `capture.ignoreSubagents` | `true` | 子智能体的轮次不进个人日记 |
| `capture.maxChars` | `4000` | 单条上限 |
| `capture.redact` | `[]` | 正则列表，命中的行替换为 `[已隐藏]` |

入口：

- 人类：`/cnote-capture`（`ctx.commands`）切换当前会话的自动捕获，或立即捕获上一轮；
- 模型：`journal_capture` 工具，让 agent 在「这次讨论值得记」时主动写；
- 定时：`/cnote-review` 或 `ctx.schedule` 每日汇总当天结论（也可以每周做一次回顾）。

### 6.5 代码骨架

```ts
export const name = 'cnote-capture'
export const inject = ['cnoteJournal']

export function apply(ctx: Context, config: CaptureConfig) {
  const tails = new Map<SessionId, TurnBuffer>()

  ctx.on('session/event', (session, event) => {
    if (config.ignoreSubagents && session.header.origin === 'subagent') return
    const tail = tails.get(session.id) ?? { user: [], assistant: [], tools: [] }
    switch (event.type) {
      case 'user/message': tail.user.push(event.data); break
      case 'assistant/message': tail.assistant.push(event.data.message); break
      case 'tool/call': tail.tools.push(event.data.name); break
      case 'tool/result': /* 记录错误码 */ break
      case 'turn/end':
        tails.delete(session.id)
        if (shouldCapture(session, config))
          void ctx.cnoteJournal.appendTurn(session, event.data.turn, tail)
        return
    }
    tails.set(session.id, tail)
  })
}
```

### 6.6 三层落点：日记不是对话存档

6.3 的整轮条目是 `auto` 模式的形态。默认 `manual` 时，只写「结论 / 摘录 / 指针」，不写整轮对话。

| 层 | 放什么 | 位置 | 谁写 |
| --- | --- | --- | --- |
| 轨迹层（已有） | 完整问答、工具调用、错误、耗时 | DSH 会话日志，用 `session_event_read` / `session_event_search` 回看 | DSH 自动 |
| 日记层 | 结论、决策、摘录、开放问题 + 来源指针 | `Journal/YYYY-MM-DD.md` | 用户动作 / agent 工具 / 每日整理 |
| 知识层 | 可复用的方法、概念、项目说明 | `Notes/`、`Projects/` | agent 或用户 |

三条规则：

1. **不要在日记里复制整段对话**。DSH 已经存了，复制只会制造第二份会过期的真相，还把日记撑成日志。
2. **每条日记条目必须带来源**（session id + turn）。细节回会话日志看，日记只负责「值得再读一遍」的部分。
3. **同一结论第三次出现时提升为知识笔记**，日记只留链接。日记是时间线，笔记是结论的归宿。

### 6.7 两个写入时机

| 时机 | 触发 | 做什么 |
| --- | --- | --- |
| 即时 | 用户说「记一下 / 存到日记」，或选中一段点「存入日记」 | `journal_capture` 原样保存，不经过总结 |
| 每日整理 | 晚上定时任务或 `/cnote-review` | 汇总当天多个会话的结论，顺手提升知识笔记 |

不建议「每轮自动让模型总结再写」：多一次调用、多一次幻觉，还会打断 KV cache。`auto` 模式只用于「不想漏」的场景，且建议只写 6.3 的整轮条目、不做二次总结。

给 `AGENTS.md` 加一条硬规则：**只在用户明确要求，或结论明显可复用时才调用 `journal_capture`；不确定就先问一句**。模型自发的「我觉得这个值得记」大多会变成噪音。

### 6.8 只保存「一部分」怎么落

- **选中即原文**：`journal_capture` 的 `text` 由用户或调用方传入，不让模型复述，避免二次失真。
- **三种粒度**：结论（1–3 句）/ 摘录（原文块，可含代码）/ 指针（只记「这件事在 s-8f3a#7 讨论过」）。
- **一次多条**：一轮对话可以产出多条结论，工具接受数组，每条独立 marker。
- **长内容**：短代码进条目；长代码、日志、表格提升为 `Notes/` 里的笔记，条目里只留链接。

```ts
journal_capture({
  items: [{
    kind: 'conclusion' | 'decision' | 'snippet' | 'pointer',
    title: '6–20 字',
    text: '1–3 句，可含短代码块',
    links: ['Notes/DSH 文件访问'],
    tags: ['dsh', '架构'],
    source: { session: 's-8f3a', turn: 7 },   // 缺省 = 当前轮
  }],
})
```

### 6.9 去重、冲突与隐私

- marker 用 `session + turn + kind + sha256(text)` 前 8 位，重复直接跳过；
- 同一标题的结论默认不合并，保留时间线；「提升为笔记」时再去重；
- 追加写走 `FsVersion` 守卫，冲突重读重试一次，绝不覆盖；
- 默认不写 reasoning、不写工具完整输出；`redact` 正则过滤密钥/令牌；单条长度上限。

### 6.10 条目样式

```markdown
## 对话结论

### 15:33 · DSH 的 fs 没有 rename/delete
cnote 的 FileManager 不能直接搬；v1 只做读/建/追加，重命名回 cnote 做。
来源：[[Notes/DSH 文件访问]] · s-8f3a#7 · #dsh #架构

### 16:10 · 日记写入要用版本守卫
`writeText(..., { kind: 'replaceIfVersion' })`，冲突重读重试，不能覆盖。
来源：s-8f3a#12 · #实现
```

一条结论不超过 3 行；超出说明它其实是知识笔记，应该提升。

### 6.11 收尾契约：让每轮回答自带一行可提取的总结

「每次对话前插钩子要求总结」可以拆成两个职责，不要合成一个「每轮注入提醒」：

| 位置 | 机制 | 作用 |
| --- | --- | --- |
| 常驻 | `ctx.systemPrompt.section` | 声明格式契约，内容不随轮次变化，请求前缀稳定 |
| 收尾 | `ctx.on('agent/turn-stopping')` | 检查最后一条 assistant 消息，缺总结就 `agent.steer()` 补一次 |

为什么不用 `agent/pre-step` 每轮注入：提醒内容不变却改变请求前缀，会打断 KV cache，还会在历史里堆一串重复消息。格式契约是**常驻**的，就该放在系统提示里。

契约文本示例：

```text
每轮回答的最后一行必须是：
小结：<一句话结论>｜<关键依据或改动>｜<未决或下一步>
确实没有可总结的内容时写：小结：无
```

解析规则：取本轮最后一条 `assistant/message` 的文本块，匹配最后一个 `^小结[：:]` 行；忽略代码块内的同名行；匹配不到就回退到末段（截断 200 字）并标记 `fallback`。**不要用自然语言去「找那句话」**——模型措辞必然漂移，必须有固定前缀。

闸门逻辑（每轮最多补一次，避免死循环）：

```ts
const nudged = new Set<string>()
ctx.on('agent/turn-stopping', ({ agent, turn }) => {
  if (agent.session.header.origin === 'subagent') return
  const key = `${agent.id}:${turn}`
  if (nudged.has(key)) return
  if (hasSummary(lastAssistantText(agent.session))) return
  nudged.add(key)
  agent.steer({
    content: [{ type: 'text', text: '按约定补一行：小结：<结论>｜<依据或改动>｜<未决或下一步>' }],
    source: { kind: 'cnote' },
  })
})
```

成本说明：总结是**回答本身的一部分**，不额外调用模型，只多输出几十个 token；只有「缺总结被 steer」时才多一步。若不想付这个代价，可以关掉闸门，只保留解析回退。

副作用要接受：每轮都总结会让简单回答也带一句套话。缓解办法是在每日汇总时过滤（`小结：无`、过短、与上一条重复），而不是在生成时放宽要求。

### 6.12 日记侧：拉取重建，而不是逐条追加

你描述的「查当天所有 session 的总结，再汇总进日记」是**拉取模型**，比 push 更适合日记：

- **幂等**：同一份会话日志重放多少次都得到同一段；
- **可补跑**：DSH 没开、崩溃、改了格式，都能重算；
- **可回溯**：每条小结都带 `session#turn`。

```ts
const day = localDayRange(now, config.timeZone)       // 按本地时区切天
const sessions = await ctx.sessionQuery.listSessions()
const rows: SummaryRow[] = []
for (const record of sessions) {
  if (record.header.origin === 'subagent') continue
  const { events } = await ctx.sessionQuery.readSession(record.id)
  for (const event of events) {
    if (event.type !== 'assistant/message') continue
    if (event.time < day.from || event.time >= day.to) continue
    const summary = extractSummary(event.data.message)
    if (summary) rows.push({ time: event.time, session: record.id, turn: event.data.turn, summary })
  }
}
```

然后**整节替换** `## 对话小结`，其余小节原样保留。这比「追加一条」稳：重复运行不会产生重复条目，排序也自然。

边界：

- 只收 `turn/end.reason.kind === 'completed'` 的轮次；中断、报错、`max-tokens` 跳过或标灰。
- 会话跨天按**事件时间**过滤，不能按 `created-at` 过滤会话——昨天创建、今天继续的会话会被漏掉。
- 子智能体、工作流内部的 agent 默认排除。
- 时区固定用本地，不要用 UTC 切日。
- 可选再压缩：把 rows 交给模型压成 3–5 条「今日要点」。每天一次调用可以接受；保留 rows 原文，模型只负责压缩去重，不负责「发现」。

### 6.13 触发时机

| 入口 | 行为 |
| --- | --- |
| `/cnote-digest` | 重建今天的 `## 对话小结` |
| `/cnote-digest 2026-10-30` | 补跑某一天 |
| 每天 22:00 定时 | `ctx.schedule` 或 DSH 定时任务自动重建 |
| 面板角标 | 显示「今日已记 N 条」，不必每次写盘 |

依赖 `ctx.sessionQuery` 后端（`@deepseek-ai/dsh-session-query-sqlite`）。没有挂载时退化：在 `session/event` 的 `turn/end` 直接把小结 push 进当天文件——能用，但不可重算，也可能漏。

## 7. 知识检索

### 7.1 索引什么

沿用 cnote 的解析层（它本身不依赖 DOM），只保留：frontmatter 属性、`[[双链]]`/`![[嵌入]]`、`#标签`、标题层级、任务/列表。丢弃：worker、归档压缩、OPFS 远端状态。

索引结构建议：

```ts
interface NoteMeta {
  path: string
  title: string
  mtime: number
  size: number
  frontmatter: Record<string, unknown>
  tags: string[]
  links: string[]      // 出链目标（未解析）
  headings: string[]
  tasks: { text: string; done: boolean; line: number }[]
}
```

持久化放 `storage` 域（JSON）即可；量大再换 SQLite FTS5。刷新策略：按需加载 + mtime 跳过未变文件 + 手动重建命令。

### 7.2 工具面（5 个，别多）

| 工具 | 参数 | 返回 | 为什么不用现成工具 |
| --- | --- | --- | --- |
| `note_search` | `query`, `tag?`, `limit?` | 笔记级命中：路径、标题、标签、片段、反链数 | `grep` 给的是行，不是「哪篇笔记值得读」 |
| `note_read` | `path`, `section?` | 正文 + frontmatter + 出链/反链 + 标题树 | `read` 只给文本，没有双链语义 |
| `note_create` | `path`, `content`, `template?` | 新路径或冲突错误 | 需要库内路径校验与模板 |
| `note_append` | `path`, `text`, `heading?` | 新版本号 | 需要版本守卫的追加语义 |
| `journal_today` | `date?` | 当天日记路径（不存在则按模板创建） | 需要日期格式与模板规则 |

`journal_capture` 是第 6 个，但它属于「会话 → 日记」而非「库 → 模型」，可以放在同一个插件里，也可以由 capture 插件单独注册。

边界：

- 不要重做 `read`/`write`/`edit`/`grep`/`glob`；
- 不要重做会话检索，历史问答用 `session_event_search`；
- 工具描述写「行为 + 返回什么」，参数规则写在参数上，默认值写进 schema。

### 7.3 渐进式披露

- `ctx.systemPrompt.section` 只放 10 行以内的库约定（根目录、目录用途、何时写日记）；
- 详细规范（frontmatter 字段、项目/任务语法、日记模板）放 `<vault>/AGENTS.md` 或 `.cnote/Guide.md`，让模型按需 `read`；
- 这比把 2000 字塞进系统提示更省 token，也更好改。

## 8. 界面策略

| 方案 | 做法 | 工作量 | 体验 | 风险 |
| --- | --- | --- | --- | --- |
| A. 复用 DSH | 聊天下达指令；右侧文件树 + Markdown 预览看笔记 | 0 | 编辑弱，但当天可用 | 无 |
| B. iframe 现有 SPA | Host 注册静态路由服务 cnote `dist/`；client 插件在 `main` 面板放 iframe；cnote 换一个走 HTTP 的 VaultAdapter | 1–2 周 | 完整保留编辑/图谱/Canvas | 两套前端、双写冲突、鉴权要自己加 |
| C. 原生 client 插件 | 用 DSH Slot 写 Cnote 面板；把 CM6 编辑器挂进 React ref；只移植真正用的视图 | 3 周+ | 最统一，可做「对话 + 笔记」同屏 | 工作区/布局/设置基本重写 |

推荐顺序：**A →（需要完整编辑时）B →（确定长期投入时）C**。理由：A 能立刻验证「知识 + 轨迹」这件事是否成立；B 用最小代价保住 cnote 多年积累的编辑体验；C 只有在同屏协作（对话旁边就是当天日记/反链）成为刚需时才值得。

如果走 C，第一版只做三个面板：今日日记、当前笔记反链、任务清单。编辑器最后做。

## 9. cnote 插件 → DSH 形态映射

| cnote 插件 | DSH 形态 | 阶段 |
| --- | --- | --- |
| core/file-explorer | 直接用 `sidebar-files` | 已有 |
| core/daily-notes | `cnote-journal` 服务 + `/journal` 命令 | M2 |
| core/templates | journal 模板配置（后期独立模板服务） | M2 |
| core/backlinks | `cnoteIndex.backlinks` + `note_read` 返回 | M3 |
| core/tags | 索引 + `note_search` 的 `tag` 参数 | M3 |
| core/search | `note_search`（索引）与 `grep`（原文）分工 | M3 |
| core/bases | `cnote-query` 服务 + 可选工具；表达式解析可复用 `baseExpression.ts` | M5 |
| tasks | tasks 服务 + 工具 + 客户端面板 | M5 |
| projects | projects 服务 + 工具 + 客户端面板 | M5 |
| calendar | 纯客户端面板 | M5 |
| global-graph | 纯客户端面板（读索引） | M6 |
| recent-files | 客户端小组件，或直接用会话列表 | 不做 |
| folder-notes | 变成库约定（AGENTS.md），不需要插件 | — |
| canvas / excalidraw | 文件类型支持；先不移植渲染器 | M6 |
| sync | 删除，交给 git / DSH 工作区 | — |
| recall（回忆模式） | 客户端编辑器扩展；或做成「复习」工具/工作流 | M6 |
| core/editor | 后置：先预览，再考虑 B/C 方案 | M4+ |

## 10. Cordis 接线

### 10.1 bundle patch

```yaml
# cordis.patch.yml
- insert:
    - id: cnote-vault
      name: '@local/dsh-cnote/vault'
      config:
        vaultRoot: ''            # 空 = 按会话 cwd 向上找 .cnote/
        exclude: ['.cnote/**', '.obsidian/**', 'node_modules/**']
    - id: cnote-journal
      name: '@local/dsh-cnote/journal'
      config:
        folder: Journal
        dateFormat: YYYY-MM-DD
    - id: cnote-capture
      name: '@local/dsh-cnote/capture'
      config:
        mode: manual
        includeToolTrail: true
    - id: cnote-index
      name: '@local/dsh-cnote/index'
    - id: cnote-tools
      name: '@local/dsh-cnote/agent'
```

服务类插件用 `static inject` 声明依赖，Cordis 会保证顺序并在依赖缺失时不激活：

```ts
export class CnoteVault extends Service {
  static inject = ['fs']
  constructor(ctx: Context, public config: VaultConfig) {
    super(ctx, 'cnoteVault')
  }
}
```

### 10.2 工具注册

```ts
ctx.tools.register(defineTool({
  name: 'note_search',
  description: 'Search the cnote vault by title, tag, or content. Returns note paths with short snippets; read a hit before editing it.',
  parameters: {
    query: { type: 'string', required: true, description: 'Words, or a #tag.' },
    limit: { type: 'number', description: 'Max notes, default 10, max 30.' },
  },
  output: {
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          title: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          snippet: { type: 'string' },
        },
        required: ['path', 'title'],
      },
    },
    render: (_args, value) => [{ type: 'text', text: value.map(v => `${v.path} — ${v.snippet}`).join('\n') }],
  },
  async execute(args, exec) {
    const agent = ctx.agents.requireInitiator()
    return ctx.cnoteIndex.search(agent.session, args.query, args.limit ?? 10)
  },
}))
```

### 10.3 人类命令

```ts
ctx.commands.register({
  name: 'journal',
  description: '打开或创建今天的日记',
  async handler({ agent }) {
    const path = await ctx.cnoteJournal.ensureToday(agent.session)
    return { kind: 'success', text: `已写入 ${path}` }
  },
})
```

命令与工具的区别：命令给人敲，工具给模型调；同一能力可以两边都挂，但不要只挂工具却指望用户记得名字。

### 10.4 生命周期

- 事件订阅用 `ctx.on`（随插件卸载自动解除）；
- watcher、定时器、队列用 `ctx.effect(() => () => cleanup())`；
- 异步任务传 `exec.signal`，卸载后不得再写界面或落盘；
- 不要在 `session/event` 回调里 `await` 长任务——事件是 fire-and-forget，异步部分自己 catch。

## 11. 里程碑

| 阶段 | 交付 | 验收 |
| --- | --- | --- |
| M0（1 天） | 把 vault 目录作为 DSH 工作区打开；写 `AGENTS.md` 约定目录与日记格式；用 `read`/`grep`/`write` 手动跑通「查知识 → 写日记」 | 不改一行代码，模型能按约定读写 |
| M1（3–5 天） | `cnote-vault` + `cnote-tools`（search/read/create/append） | 新会话里问「我以前怎么解决 X」，工具能命中并引用笔记 |
| M2（3–5 天） | `cnote-journal` + `cnote-capture` + `/cnote-capture` | 一轮问答后日记出现条目；重复触发不重复写；并发写冲突可见且可恢复 |
| M3（1 周） | `cnote-index`（双链/标签/任务）+ 反链查询 | 关闭任何面板都不影响工具；索引刷新不阻塞会话 |
| M4（1–3 周） | 界面：先 iframe 或三面板 | 对话与当天日记同屏；打开笔记不丢滚动/选区 |
| M5+ | bases / tasks / projects / calendar | 每项都能独立关闭，互不破坏 |

## 12. 风险与待决

1. **双写冲突**：用户在 cnote 网页里编辑、agent 同时在写。靠 `FsVersion` 守卫 + 追加语义缓解；不要做「读全库 → 改 → 覆盖」。
2. **沙箱边界**：vault 必须在会话工作区内，否则 `workspace-write` 会拒绝写。跨工作区的库需要 `danger-full-access` 或专用 provider，不建议默认放开。
3. **目录操作缺口**：rename/delete 没有原生支持，v1 必须接受「重命名回 cnote 做」，否则要引入 VaultAdmin 的额外风险。
4. **工具膨胀**：每个工具 schema 都进请求前缀，改动还会打断 KV cache。工具数控制在 5–6 个，合并同义操作。
5. **隐私**：日记是持久、可见、可能被同步的文件。默认 `manual`，默认不写 reasoning，提供 redact 正则。
6. **索引一致性**：没有递归 watcher，索引一定会有滞后。对外要能回答「这是缓存的，可能落后 N 秒」，并给手动重建入口。
7. **多库/多工作区**：按会话 cwd 定位是自然的，但「一个 DSH 同时开两个库」的 UI 表达需要设计。
8. **前端重复**：iframe 方案会让 cnote 与 DSH 各有一套导航和设置，长期看是债；只作为过渡。

## 13. 建议的第一步

1. 用 `cnote-demo-vault/vault` 作为工作区开一个新会话，写一份 30 行的 `AGENTS.md`（目录职责、frontmatter 字段、日记条目格式、什么时候该写日记）。
2. 让 agent 只用现有 `read`/`grep`/`write` 完成一次「查旧笔记 → 写今天的日记」，记录它实际需要哪些语义。
3. 把第 2 步里反复出现的动作固化成 M1 的四个工具——工具应当从真实使用里长出来，而不是照着 cnote 的 API 翻译。

M0 通过后再动代码；M1 的包骨架（`package.json` + patch + vault 服务 + 4 个工具）可以直接从本设计生成。
