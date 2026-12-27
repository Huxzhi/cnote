# 插件开发规范（API 1）

## 数据能力与界面插件

`ctx.metadata.getIndexingStatus()` 可以在初始化前调用，返回状态副本，用于展示扫描/链接解析进度；它不触发扫描，不代替 `initialized` 或 `onResolved`。字段说明见 README。解析按来源去重并分批让出主线程；界面应在 onResolved 后读取一致的聚合结果，不根据某一个待办计数为零推断任务已经完成。

读取数据前必须检查 `ctx.metadata.initialized`。推荐注册 `ctx.metadata.onResolved(refresh)` 后执行 `if (ctx.metadata.initialized) refresh()`；初始化前只创建界面和显示加载状态。SDK 在初始化前不转发 metadata 更新回调，getTags/getFile 会拒绝提前读取。内置插件同样检查 `app.metadataCache.initialized`；核心解析与索引构建本身不受此界面门槛限制。initialized 在后续增量更新期间保持 true，数据一致性仍以 resolved 为准。

Vault、MetadataCache、Workspace 和插件生命周期属于运行时服务。标签、链接、属性和列表的基础解析与索引由 MetadataCache 提供，编辑器的数据 StateField 由编辑器安装，不由可选的高亮插件安装。关闭 `tags` 只移除标签面板及高亮；Base、搜索、其他插件仍能读取标签数据。基础解析目前始终开启，避免缓存因界面开关变成不完整数据。

使用 `capabilities: ["metadata.tags"]` 声明所需数据能力；不要为读取标签而依赖 `tags` 界面插件。当前还支持 `metadata.links`、`metadata.properties`、`metadata.lists`。自定义解析器注册和按需调度不在 API 1 中。

## 包格式与加载

复制示例 `examples/plugins/tag-summary` 到 Vault 的 `.cnote/plugins/tag-summary/`，在设置 → 插件中扫描并启用。扫描只读取包；启用时才执行代码。外部插件不能声明 core 或覆盖内置 ID。

- `manifest.json`：id 必须等于目录名，另需 name、description、version、apiVersion: 1、execution: "host"、entry: "main.js"、permissions。
- `main.js`：单文件 ES module，默认导出 `{ activate(ctx) {} }`；可以异步返回清理函数。
- `styles.css`：可选，随插件加载/卸载。请选择带插件 ID 的 CSS 选择器，避免污染主题。
- `data.json`：由 `ctx.data.load/save` 管理，不随插件更新删除。

TypeScript 必须预先打包；运行时不编译 TS、不解析 npm 包，也不支持包内相对 import。CM6 通过 `ctx.sdk.cm6`（state/view/language）共享，视图基类通过 `ctx.sdk.ItemView/View` 获取。不要打包第二份 CM6。每个包文件最大 5 MiB；OPFS 中尚未下载的包不会执行。先停用所有动态插件再扫描更新。

授权保存在当前浏览器设备，按 Vault、插件 ID 和 manifest/JS/CSS 内容摘要绑定。包更新后必须重新确认；同步来的启用配置不能替另一设备授权。可在设置中停用并撤销信任。

**host 插件是可信 JavaScript，拥有网页应用上下文的访问能力。权限声明和 SDK 检查是开发契约，不是安全沙箱；代码可绕过 SDK 使用 DOM、fetch 或全局对象。只安装你信任的代码。** API 1 不承诺隔离不可信插件。未来隔离模式需要单独的 iframe/Worker、RPC 和受控 UI 协议，不能将 host 包直接标成沙箱包。

## 权限与 SDK

| 权限 | API |
| --- | --- |
| metadata.read | metadata.getTags/getFile/onChanged/onDeleted/onResolved；getFile 返回副本，聚合界面在 onResolved 后刷新 |
| vault.read | vault.read/list |
| vault.write | vault.write(path, text, expectedContentHash?) |
| vault.delete | vault.remove |
| network.fetch | fetch；只允许 networkOrigins 中的 HTTPS origin，禁止重定向和携带凭据 |
| clipboard.write | clipboard.write |
| ui.commands | commands.register，ID 自动加插件前缀 |
| ui.views | views.register/open，视图类型自动加插件前缀 |
| editor.extension | editor.register，通过共享编辑器动态装卸 CM6 扩展 |

文件操作另需 `vaultPaths`：支持精确路径、`notes/**` 或 `**`；SDK 拒绝路径穿越和 `.cnote`，插件自身配置使用 data API。metadata.read 可读取整个库的 metadata，不受 vaultPaths 限制。networkOrigins 示例为 `["https://example.com"]`。写操作建议传 expectedContentHash 以检测冲突。所有文件操作都经过 Vault，不区分本地文件夹与 OPFS。

## 依赖和生命周期

Metadata SDK 提供 `whenReady()`、`whenSettled()`、`onChanged(path)`、`onDeleted(path)`、`onResolve(path)` 和 `onResolved()`（均需 metadata.read）。单文件内容插件用 onChanged；双链和聚合视图使用 onResolved，避免读到尚未更新的链接或逐文件重复渲染。onResolve 通知的是出链来源文件，不能仅靠“来源路径等于当前文件”来判断反链是否变化。whenReady 只等待首次完整扫描，初始化由 App 统一启动，不发起扫描或等待后续更新；whenSettled 仅等待当前更新稳定，不主动重新扫描。不要在索引更新内部等待其自身队列；事件回调保持同步，后续异步任务自行处理错误与卸载信号。

`dependencies` / `optionalDependencies` 是 `{ "plugin-id": "^1.0.0" }`。目前仅支持完整版本、`^` 和 `*`，不支持预发布版本或复杂范围表达式。必需依赖先加载；缺失、版本不符、循环依赖阻止启用。停用被依赖插件前必须先停用使用者。外部必需依赖也需要设备授权，应先在设置中信任并启用依赖。

`api.provide(value)` 发布自身 API；`api.get(id)` 只能访问声明的依赖。可选依赖不会自动启用，不存在时返回 null；用 `api.onChanged((id, available) => ...)` 处理其上线/下线，避免一直保留失效引用。

命令、视图、扩展、SDK 事件订阅自动登记清理。其他事件、计时器使用 `ctx.register(dispose)`；异步任务使用 `ctx.signal`。卸载会 abort；卸载后迟到的清理注册立即执行。不要在异步完成后继续修改已销毁 UI。activate 失败会回收已登记资源并向设置界面报告错误。

## 内置/core 插件规则

内置 TypeScript 插件与外部动态插件共享 `PluginManager` 的依赖排序、逆序卸载与 `Component` 资源清理生命周期；`core` 只是启动政策（默认加载且不可在设置中手动停用），不表示可以省略依赖声明或卸载清理。注册入口统一使用 `app.registerPlugin`，`App` 不逐一导入具体插件实现。

内置插件随应用源码一起类型检查和打包，因此只声明 `id`、`name`、`description`（以及按需声明 `defaultEnabled`、`dependencies`），在实现中直接使用 `this.app` 与 `Plugin` 基类注册方法。外部动态插件包（`.cnote/plugins/<id>/`）则必须通过完整 `manifest.json` 契约校验与本机设备信任，并在 `activate(ctx)` 中使用受权限与路径范围约束的 `PluginContext` SDK。
