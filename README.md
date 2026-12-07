# Cnote

设置 → 文件 → 更新双链的路径格式提供三种选择：短链（默认）、相对路径、从库根目录开始的路径。重命名或移动文件/文件夹时，短链模式基于操作后的文件树检查重名：名称唯一则使用 `[[笔记]]`，有重名则回退为完整库根路径 `[[目录/笔记]]`；不使用部分目录消歧。相对路径以引用笔记操作后的目录为起点，使用 `[[./笔记]]` 或 `[[../目录/笔记]]`；库根路径使用 `[[目录/笔记]]`。保留原有别名、标题/块锚点及显式 `.md` 扩展名；移动来源笔记时也会修正其已有相对出链。相对链接的打开、反链索引、嵌入及引用预览均按来源笔记解析。设置按 Vault 保存并立即生效，仅作用于本次需要更新的已索引双链，不批量改写无关笔记；仍遵守“重命名时自动更新双链”的开关与确认流程。

设置 → 编辑 → 段落 Tab 缩进默认使用 4 个空格，可改为 2 个空格或关闭，配置按 Vault 保存并立即作用于已打开的编辑器。普通段落的 Tab 在光标处插入空格，选中多行时整体增加行首缩进；Shift+Tab 删除最多一级行首空格或一个制表符。关闭后普通段落恢复 Tab 焦点导航；列表沿用原有缩进、反向缩进与空列表回车规则。写入的是真实空格，因此符合 Markdown 规则时，行首四空格可能形成缩进代码块。

颜色自动补全：在 CM6 编辑视图输入 `==` 弹出六种背景高亮颜色，输入 `**` 弹出六种加粗字体颜色。使用上下方向键选择、Enter 确认，或点击候选；选定后插入颜色球，补齐缺少的结束标记并将光标停在正文位置（如 `==🔴|==`、`**🔵|**`，`|` 表示光标），已有结束标记不会重复插入。不选颜色时可直接继续输入正文，或按 Esc 关闭菜单，保持普通高亮/加粗。代码、公式、Frontmatter 和已完成的结束标记后不触发。关闭“双等号高亮”时停止 `==` 的颜色建议，`**` 字体颜色建议仍可用。

彩色加粗：`**🔴红色**`、`**🟠橙色**`、`**🟡黄色**`、`**🟢绿色**`、`**🔵蓝色**`、`**🟣紫色**` 使用对应的字体颜色并保留粗体，`__🔴文字__` 同样支持。颜色球须紧跟起始加粗标记；普通加粗保持原样。预览隐藏颜色球，编辑时显示原始标记，预览复制仅保留正文；代码、公式和 Frontmatter 不应用此装饰。该功能独立于双等号背景高亮开关，编辑、Callout 与嵌入复用相同规则。可通过 `--markdown-strong-{red|orange|yellow|green|blue|purple}-color` 调整颜色，内置浅色与深色默认值。这是 Cnote 的加粗扩展语法，不声明为 Obsidian 原生语法。

设置 → 编辑 → 粘贴链接自动获取网站标题默认开启（按 Vault 保存）。在 CM6 正文粘贴单个 HTTP/HTTPS 网址时，异步访问网页并尝试提取标题，成功后转换为 `[网页标题](<网址>)`；键盘粘贴和编辑器右键粘贴均支持。代码、数学公式、Frontmatter 和已有链接内不转换。获取期间修改或撤销该网址会取消替换，其他位置的编辑会映射位置，保留光标；关闭视图会取消请求。最多读取 256 KiB，8 秒超时，跨域限制、离线、无标题或请求失败均保留原网址，不使用第三方代理。

设置 → 编辑 → 连续中文符号替换为英文默认开启：连续输入两个相同中文符号，原地替换为一个对应的英文符号，例如 `，，` → `,`、`。。` → `.`、`““` / `””` → `"`、`＄＄` / `￥￥` → `$`。中文方括号作为双链快捷输入例外：`【【` → `[[`、`】】` → `]]`。支持中文逗号、句号、顿号（转 `/`）、分号、冒号、问号、感叹号、单双引号、方括号、书名号，以及全角 ASCII 标点（括号、美元、井号、百分号、星号、加减号、等号、斜杠、反斜杠、竖线、波浪号等）；`——` → `-`，`……` → `.`。只处理连续相同符号，不将 `“”` 等不同符号组合替换。输入法确认后再替换；输入法自动补全成对括号时，等待光标定位后替换，例如 `【【|】】` → `[[|]]`（`|` 表示光标），保留中间的输入位置。不改写粘贴内容、单个符号或已有文本；关闭后立即停止，配置随 Vault 保存并沿用旧双括号开关的值。

Markdown 自动保存采用 5 秒空闲防抖，继续输入会重新计时。中文输入法组合输入、当前视图属性输入框、设置等弹窗及右键菜单操作期间暂缓自动保存，结束后重新等待空闲间隔；待保存内容仍显示未保存状态。手动保存及关闭文件前的保存保持原有流程。该调度不取消已开始的写入，保存期间的新修改会安排下一轮保存；光标和正文仍通过增量更新保持稳定。

CM6 支持 `==文字==` 默认黄色高亮，并兼容 Obsidian 彩色高亮：在开头的 `==` 后紧接颜色球，使用 `==🔴红色==`、`==🟠橙色==`、`==🟡黄色==`、`==🟢绿色==`、`==🔵蓝色==`、`==🟣紫色==`。预览隐藏颜色球与等号，光标进入高亮时显示原始标记供编辑；预览复制只复制显示的正文。颜色球出现在其他位置或不属于上述六色时作为普通文字保留。可与加粗、链接等行内格式组合，代码和公式中的等号保持原样。设置 → 编辑 → 双等号高亮默认开启，按 Vault 保存，修改后已打开的编辑、预览和嵌入立即更新；关闭时显示原始标记，不修改文件。可通过 `--markdown-highlight-background` 调整默认背景，或通过 `--markdown-highlight-{red|orange|yellow|green|blue|purple}-background` 分别调整六色背景；Callout、嵌入及预览复制复用相同规则。

Callout 块不使用外边距，标题与正文的间距放在块内，避免影响 CM6 的块高度测量和滚动定位。

Frontmatter 属性表根据当前编辑面板宽度自适应：宽面板保持键值两列，窄面板改为上下排列，输入框不会撑出卡片；长值仍可在输入框内移动光标查看和编辑。

支持 Obsidian Callout：`> [!note] 标题`，后续引用行作为正文；支持标准类型及别名（未知类型使用 note 样式）、`[!tip]+` 默认展开、`[!warning]-` 默认折叠和嵌套提示块。标题及正文复用只读 Markdown 预览，可包含双链、列表和公式。光标进入提示块时显示源码；默认编辑视图中点击正文或不可折叠的标题即可直接编辑，并尽量定位到点击位置，无需编辑按钮。可折叠 Callout 使用简洁的无边框箭头，点击整个标题行即可展开/收起，也支持 Tab 聚焦后按 Enter 或空格操作；标题中的链接保留跳转行为，只读预览也支持折叠。折叠状态只影响当前显示。CM6 右键“更改格式 → Callout 提示块”可将选中文字包装为提示块，未选中时插入默认模板。

开发文档：[项目架构与功能开发指南](docs/architecture.md) · [插件开发规范](docs/plugin-development.md) · [DSH Vault Index 插件软件设计指南](docs/vault-index-plugin-design.md)。仓库级开发约束见 [AGENTS.md](AGENTS.md)。

DSH Host 插件 **cnote-core** 位于 [dsh-cnote/packages/core](../dsh-cnote/packages/core/README.md)，实现 `ctx.vaultIndex`：通过 `ctx.fs` 扫描库，解析 Markdown metadata 与双链，使用 `ctx.storageDomain` 按库持久化缓存，并以 `vault-index/ready|changed|resolved|error|config-changed` 事件通知消费者。服务提供 `blockedPaths` 屏蔽路径，以及带 `FsVersion` 守卫的 `readFile`/`writeFile` 和供客户端调用的 `/api/vault-index/*` 路由。core 同时提供配置页与 `cnote` 数据源。

其余子插件统一由 [cnote bundle](../dsh-cnote/README.md) 安装：**cnote-workspace**（[workspace](../dsh-cnote/packages/workspace/README.md)：侧栏/主面板、文件树、metadata、多 tab、拖拽分屏、`cnoteWorkspace` ViewRegistry）、**cnote-cm6**（[cm6](../dsh-cnote/packages/cm6/README.md)：Markdown CM6 编辑/预览）、**cnote-image**（[image](../dsh-cnote/packages/image/README.md)：图片查看器）和 **cnote-pdf**（[pdf](../dsh-cnote/packages/pdf/README.md)：PDF 查看器）。文件树由 workspace 从 `cnote` 服务读取并渲染；编辑保存仍使用版本守卫。

CM6 支持 `$E=mc^2$` 行内公式及独占一行的 `$$…$$` / 多行 `$$` 块级公式，使用本地打包的 KaTeX（含字体，无需 CDN）。编辑时光标进入公式范围显示源码，离开后渲染；可点击公式编辑，只读预览始终渲染。代码中的美元符号和转义的 `\$` 不作为公式处理，未闭合公式保留源码，语法错误显示错误提示而不中断编辑。“复制预览文本”将公式复制为一份 TeX 表达式，避免 KaTeX 双重 DOM 产生重复内容。

“设置 → 文件 → 重命名时自动更新双链”默认开启，配置保存在当前 Vault 的 `.cnote/settings.json`，修改立即生效。关闭后重命名/移动会等待索引并检查入链；有引用时询问“更新链接并重命名”“仅重命名”或“取消”，无引用时直接执行。单次选择不改变默认设置；重新开启仅影响后续操作，不追溯修复之前的链接。

通过应用重命名或移动文件/文件夹时，FileManager 使用 metadataCache 的反向链接索引更新引用它们的 Markdown 双链，保留显示别名、标题/块定位和显式 `.md` 扩展名，目标改用 Vault 相对路径以避免同名歧义。先保存已打开的草稿并等待索引就绪，再读取引用文件；写入带版本校验，冲突时保留新内容并报告未更新的文件。仅处理已建立索引的双链，不会为了发现未知引用下载全部远端正文；外部文件系统重命名不触发此改写。

Markdown 自动保存仅提交 Frontmatter 实际变化的文字，日期未变化时不重复更新编辑器。首次补充 Frontmatter 后光标仍留在原正文位置；已有属性表在字段结构不变时复用 DOM，避免保存时闪动，自动日期更新不单独进入撤销历史。

空列表项按 Enter 时先向前退一级缩进，保留列表标记；已到顶层时再取消列表格式，不插入额外空行。普通列表、任务列表和自定义前缀均遵循此规则；有正文时仍延续同级列表，自动折行的显示缩进不受影响。

列表内容超过编辑器宽度时，自动折行采用悬挂缩进，续行对齐列表正文；编辑和只读预览均支持无序、有序、任务列表及自定义前缀，缩进仅影响显示，不修改 Markdown 内容。

CM6 列表中按 Enter 会延续当前列表层级和缩进：无序列表继续使用原标记，有序列表继续编号，标准任务列表继续生成待办项。空列表项遵循 Markdown 默认的退级/退出行为；`- -`、`- =` 等自定义前缀仍优先使用原有续行规则。

“设置 → 编辑 → 自动日期忽略文件夹”可独立配置不自动维护日期的目录，每个条目填写一个相对 Vault 根目录的路径（如 `Templates`、`资源/模板`），输入时自动补全 Vault 中的文件夹，可点击“＋”增加条目或单独删除，包含子目录，区分大小写，不支持通配符。配置保存在 `.cnote/settings.json`，修改后立即生效；留空恢复所有目录的日期维护。被忽略的 Markdown 保存时不会自动添加或更新 `created`、`updated`、`dated`，已有字段和模板占位符保持原样；文件仍正常显示、索引和同步，不与模板插件目录联动。

CM6 选中文字后右键可选“复制预览文本”：将完整文档快照放入临时只读 CM6 实例，复用页面的预览扩展，从实际渲染的选区提取文字，再销毁临时实例。不再使用单独的 Markdown 去标记转换器。标题、链接、BuJo 自定义前缀等按页面预览规则显示，保留正文和空行；代码符号保持原样，表格按制表符与换行输出，不复制预览操作按钮。长文会遍历渲染区域，避免只复制屏幕内的内容；复制不改变原文或选区。只读预览的普通复制/快捷键复制也使用该流程；编辑模式的普通“复制”仍复制原始 Markdown。输出为预览文字，不包含颜色样式或图片/PDF 的图像内容。行首为 `- - `、`- = `、`- ~ ` 等组合前缀时，按 Enter 自动延续前缀与缩进；空前缀行再次 Enter 退出，代码块和表格内不启用该规则。

首次进入或切换 Vault 的选择页提供“体验示例笔记库”：无需 Token，自动连接 `huxzhi/cnote-demo-vault` 的 `main` 分支、`vault` 目录，下载示例正文并完成初始索引后打开 `Home.md`。每次从该入口创建独立的“Cnote 示例”副本，同名时自动编号；本页失败重试复用已创建副本及已下载文件。进度与 GitHub 限流等错误在首页显示。后续可从 OPFS 历史列表打开已有副本，避免重复下载；公开 API 仍受未认证额度限制，不包含共享 Token。

Tab 栏按标签 ID 复用 DOM，切换页面只更新选中状态，保留横向滚动位置和键盘焦点；新增、关闭、排序及标题变化按需更新，不再整体替换标签栏。

已打开的文件页面在切换 tab 时保持 DOM 挂载，仅隐藏非当前页面，不重新插入编辑器或 PDF iframe。每个分屏独立切换可见页面，隐藏页禁止焦点交互；文件视图默认 keep-alive，不参与 LRU 淘汰，关闭标签或工作区销毁时释放资源。代价是同时打开大量文件会占用更多内存。

本地案例仓库位于 `cnote-demo-vault/`，独立维护 Git 历史，不纳入应用源码提交。其 `vault/` 提供可公开的示例笔记、任务、Base 和 Canvas，仓库根目录包含宣传首页与 GitHub 发布说明；该目录需单独上传，不会随本仓库 clone 自动获取。

索引任务持续超过约 600ms 时，Notice 会显示扫描、更新与链接解析的待办数量，每 250ms 检查并按需更新同一个通知。短任务不弹窗；完成后自动收起，手动关闭后本轮不再弹出，关闭应用或切库会清理通知和计时器。

拖拽工作区时，只有从 tab 栏拖出的标签页会触发内容区分屏或移动标签。文件树拖到 CM6 由编辑器插入 WikiLink，不会触发分屏；拖到 tab 栏仍可打开文件。

### 数据能力与动态插件

链接解析使用去重来源队列：每批最多处理 64 个来源文件，每个文件每解析 256 条引用让出一次主线程；同一来源因多个名称命中也只排队一次。等待更新完成的接口会等待该队列，全部处理完成后才发布 `resolved`。`metadataCache.getIndexingStatus()`（插件为 `ctx.metadata.getIndexingStatus()`，需 metadata.read）返回只读快照：`initialized`、`phase`（idle/scanning/resolving/updating/disposed）、`remainingScanFiles`（本次扫描尚未处理的文件数）、`pendingUpdates`（包含正在执行的更新任务及排队的前台任务数）、`pendingLinkSources`（未完成出链更新的来源数）。这些是待办数量，不是固定总量的百分比；idle 也不等于首次初始化完成，初始化请检查 initialized。

`metadataCache.initialized` 是公开只读状态：首次完整扫描及派生索引完成前为 `false`，完成后为 `true`，关闭时恢复 `false`；后续正常增量更新不重置。依赖数据的视图在初始化期间显示“正在初始化索引…”，收到首次 `resolved` 后读取完整数据。动态插件通过 `ctx.metadata.initialized` 查询，SDK 在初始化前不转发数据更新事件，直接读取会抛出明确错误。插件应先订阅 `onResolved`，若当前已 initialized 再立即刷新；无需阻塞插件加载。

Metadata 事件分为 `changed(path)`（单文件解析完成）、`resolve(path)`（该来源出链完成解析）、`resolved()`（本轮更新队列完成）。`deleted(path)` 在删除路径数据后通知，相关出链随后更新。增量和批量更新都发布完成事件，未变化的复查不重复广播。双链、标签、Base 和全局图谱聚合视图在 `resolved` 时刷新。`whenReady()` 只等待首次完整扫描，不发起扫描，也不等待后续增量更新；App 在插件加载前统一启动首次扫描，即使关闭周期性后台扫描也会执行一次初始化；`whenSettled()` 等待 Vault 与 metadata 当前更新队列稳定，包含等待期间加入的任务。旧 `whenIdle()` 仍只等待调用时的 metadata 队列。不要在索引更新内部等待其自身队列。此事件约定参考 Obsidian，但参数保留 Cnote 的路径字符串，重命名仍兼容原有删除/更新通知。

Metadata 双链索引区分批量扫描与日常更新：批量扫描完成后统一解析待更新出链；单文件更新只重算自身，以及受文件名、路径或别名变化影响的引用来源。`metadataCache.getOutgoingLinks(path)` 返回 `resolved` / `unresolved` 两组出链（未解析包含缺失和歧义）。目标名称反向索引同时覆盖两组，新增同名文件、删除或别名变动都能正确更新反链及重复引用计数。标签、属性等聚合索引目前仍采用全量重建。

标签、链接、属性和列表解析由核心 MetadataCache 提供；关闭可选的标签插件仅关闭面板和高亮，编辑保存仍保留标签数据。插件通过数据 capabilities 声明需求，无需依赖标签界面插件。

支持从 Vault 的 `.cnote/plugins/<id>/` 加载 `manifest.json`、单文件 ESM `main.js` 和可选 `styles.css`。设置 → 插件中扫描、确认权限并启用；新包默认关闭，代码更新或更换设备需要重新信任。当前是可信 host JavaScript，权限检查不构成安全沙箱。支持必需/可选依赖、版本检查、循环检测及卸载清理；内置 core 也声明统一契约。

完整接口、权限范围、兼容边界与可运行示例见 [插件开发规范](docs/plugin-development.md) 和 [标签概览示例](examples/plugins/tag-summary/manifest.json)。

项目图标采用液态玻璃风格：暖灰香槟色渐变圆角底、半透明折角笔记、边缘高光和带连接点的白色字母 C。矢量源文件为 `public/favicon.svg`，同时提供 32px 浏览器图标及 180px Apple Touch 图标。

Cnote 是一个运行在浏览器中的 Vault 笔记应用。文件可以来自用户授权的本地文件夹，也可以位于浏览器的 OPFS。`main.ts` 先取得一个 `VaultAdapter`，再为它创建一个 `App`；`App.start()` 在内部创建唯一的 `Vault`、MetadataCache、Workspace、命令、设置和插件运行环境。

本文记录当前代码的实际运行框架、组件职责和开发边界。修改启动流程、存储、metadata 或插件前，建议先阅读“启动与关闭时序”“数据存放位置”和“开发约束”。

## 开发与验证

```bash
pnpm install
pnpm dev
pnpm build
pnpm test
```

开发服务器由 Vite 提供。浏览器需要支持 OPFS；若使用本地文件夹 Vault，还需要支持 File System Access API 的 `showDirectoryPicker`。

CM6 主编辑区默认保留底部留白及最小可点击高度。点击正文下方空白处可聚焦并将光标放到文末，不会插入额外空行。主题可通过 `--editor-padding-top`、`--editor-padding-inline`、`--editor-padding-bottom`、`--editor-min-height` 调整；只读预览和嵌入编辑器不增加这段留白。

CM6 聚焦时不显示外框高亮，保留正常光标和文字选中效果；其他控件保留键盘焦点提示。

顶部 frontmatter 属性表的字段名和值支持浏览器原生补全，候选实时读取 MetadataCache 已有字段及对应字段的值。字段名排除当前表中已使用的其他字段；数组值按逗号续填并保留已有项。聚焦或输入时更新候选，最多显示 100 项，仍允许输入任意新值，失焦后写回笔记。

Markdown 的 CM6 网页链接扩展会识别 `http://`、`https://`、`www.` 裸网址，以及 `<网址>` 和 `[文字](网址)`，添加链接样式并支持单击在新标签页打开。编辑器、只读预览和反链上下文预览共用此扩展；代码块、行内代码、frontmatter、图片和 Wiki 内部链接不参与网页跳转。仅允许 HTTP/HTTPS 协议，跳转不会改变笔记内容。

### 离线文件树与应用启动

OPFS 仅远端文件也会将路径和文件名登记到 metadataCache 的链接索引，无需先下载即可解析双链并点击打开；打开时才按需下载正文。别名、标签和该文件内部的出链仍依赖同步的 metadata 归档或正文解析，不会为补全这些数据自动下载整个库。

打开仅远端的文件时，文件页面显示“正在下载中…”，读取完成后展示正文，失败则显示对应视图的错误提示。该状态由 FileView 统一管理，适用于文本、图片和 PDF；下载期间隐藏旧内容并禁止操作，切换文件或关闭页面会清理提示，本地已下载文件不显示下载提示。

本地文件夹与 OPFS 写入在 `write()` / `close()` 失败时会尝试 `abort()`，并保留原始错误。浏览器生成的 `.crswap` 临时文件（大小写不敏感）会从文件枚举、扫描、远端目录及缓存目录恢复中过滤，不进入笔记索引或同步下载；临时文件替换正式文件时仍触发重新扫描。应用不会主动删除磁盘上的临时文件，避免干扰进行中的保存。

GitHub / WebDAV 同步通过保留浏览器上下文的 `fetch` 调用读取目录与下载正文，避免出现 `Failed to execute 'fetch' on 'Window': Illegal invocation`。

GitHub 同步失败会显示 API 返回的原因，区分限流、Token 失效与权限不足；限流时展示响应头提供的等待秒数或额度重置时间。遇到 403 请查看具体原因：限流需等待后重试；Token 权限不足需授权目标仓库的 `Contents: Read-only`。普通 403 不直接判定为限流。

文件视图统一使用 `Vault`，无需判断本地文件夹或 OPFS：

- `refreshFileTree()`：刷新适配器支持的远端目录，再扫描文件树；远端失败时保留历史目录及本地文件，并向调用方报告错误。
- `getFileTreeStatus()`：查询远端文件能力、刷新失败状态和是否已有远端目录快照。
- `isFileDownloaded(path)`：查询当前树节点是否在本地可用；`read()` / `readBinary()` 优先读取本地正文，按需获取远端正文。

OPFS 文件树合并实际文件与 IndexedDB 保存的远端目录，标记“已下载 / 仅远端”，并支持“只看已下载”。没有历史目录时只扫描实际 OPFS 文件。断网不会阻止打开已下载文件；未下载文件显示“此文件尚未下载，需要联网”。文件树的刷新只更新目录，同步插件仍负责下载配置和 metadata 归档。GitHub 递归列表被截断时逐级读取子树；WebDAV 使用 `Depth: 1` 遍历目录，子目录失败不会发布半份目录。

生产构建会生成 `sw.js`，首次联网访问成功缓存完整应用资源后，可以断网刷新或重新打开应用。资源包括动态模块、Worker、CSS 和构建输出的字体；不缓存 Vault 正文、同步凭据或远端 API 响应。需要 HTTPS 或 localhost；开发服务器不注册 Service Worker。新版本等待旧页面全部关闭后激活，避免混用两个版本。清理浏览器站点数据会同时移除离线缓存及 OPFS 文件。

浏览器回归验证（先运行 `pnpm build`，测试环境需安装 Playwright 和 Chrome）：

```bash
node scripts/test-offline-browser.mjs <playwright/index.mjs路径> <Chrome可执行文件路径>
```

此测试覆盖 WebDAV 遍历失败、断网刷新和新开页面、下载标记及筛选、OPFS 正文预览和未下载文件提示。

## 总体架构

```mermaid
flowchart TD
  Main[main.ts<br/>应用入口与 App 切换] --> Gate[vaultGate.ts<br/>Vault 选择页]
  Gate --> Adapter[VaultAdapter<br/>本地文件夹 / OPFS<br/>files + watchers]
  Main --> App[App<br/>单 Adapter / 单 Vault 运行实例]
  Adapter --> App
  App --> Vault

  Vault[Vault<br/>adapter + fileMap + root]
  App --> Metadata[MetadataCache<br/>公开 path→metadata API]
  App --> Workspace[Workspace<br/>布局、Leaf 与 View 生命周期]
  App --> Plugins[PluginManager<br/>核心与可选插件]
  App --> Services[FileManager / Commands / Settings / Drag]

  Vault --> Metadata
  Plugins --> Workspace
  Plugins --> Vault
  Plugins --> Metadata

  Metadata <--> Cnote[(Vault/App.config.metadataCachePath<br/>HEAD + checkpoint + delta)]
  Plugins --> Remote[GitHub / WebDAV<br/>远程文件源]
  Remote --> Adapter
  Plugins --> IDB[(cnote-sync IndexedDB<br/>凭据 + 下载确认 revision)]
  Adapter --> OpfsIDB[(cnote-opfs-state IndexedDB<br/>恢复意图 + 待发布本地变更)]
  Vault --> Cnote
  Plugins --> Cnote
```

核心原则是：

- `main.ts` 管理“打开哪个 Vault”以及 App 实例的替换，不承载业务功能。
- 一个 `App` 实例只对应一个 adapter 和一个 Vault。切换 Vault 时必须关闭并丢弃旧 App，再创建新 App。
- 所有文件操作统一走 `Vault` 抽象，功能代码不应直接操作本地目录句柄或 OPFS 句柄。
- `Vault` 是 App 持有的文件整体，组合底层 adapter，并负责规范化 `fileMap`、`root` 与查询接口。
- `MetadataCache` 对外只暴露 path→metadata；内容 hash、去重、文件身份校验和增量 change journal 都是内部实现。
- 反链、已解析链接、标签汇总和 List 内联属性倒排表等派生数据只在当前 App 内存中计算；`App.config.metadataCachePath` 指向基础缓存的持久化与同步位置，默认是 `.cnote/metadataCache`。
- IndexedDB 只保存同步凭据、`base/local/remote` 下载确认 revision、OPFS 操作意图、待发布本地变更和 Vault 历史等设备侧数据，不保存 MetadataCache 的 path 或 metadata。
- Workspace 只管理布局、Leaf 和 View 生命周期；Leaf 内部如何重绘由注册该 View 的插件决定。
- 插件通过公开注册接口扩展 View、文件类型、命令、Ribbon、设置页、CM6 扩展和菜单，并将清理函数交给插件生命周期管理。

## 启动、切换与关闭时序

### 浏览器启动

入口位于 `src/main.ts`：

1. 从浏览器 IndexedDB 读取上一次打开的 Vault 类型。
2. 本地文件夹 Vault 尝试静默恢复已授权的目录句柄；OPFS Vault 尝试打开上次记录的命名根目录。
3. 无历史记录、权限需要重新授权或 Vault 已不存在时，显示 Vault Gate。
4. Vault Gate 将“本地文件”和“OPFS”并列展示，并分别列出历史 Vault。
5. 用户选择 Vault 后，Vault Gate 把 `local` 或 `opfs` 启动条件连同 Vault 交给 `main.ts`，再通过串行的 App 切换队列创建新 `App`，避免快速切换时出现两个并行 App。`main.ts` 调用 `registerBundledPlugins(app)`，让发现的插件入口注册到该 App，然后调用 `app.start()`。

OPFS Vault 的物理位置是：

```text
navigator.storage.getDirectory()
└── cnote-vaults
    ├── <vault-name-a>
    └── <vault-name-b>
```

新建 OPFS Vault 前必须输入合法且不重复的名称。名称同时参与生成设备侧 `cacheKey`，用于隔离不同 Vault 的 IndexedDB 数据。

### `App.start()`

`src/App.ts` 是单 Vault 的组合根，启动顺序有意保持严格：

`new App(container, adapter)` 只记录挂载容器和 `VaultAdapter`，并创建当前 App 独占的 `DragManager`；此时还没有 Vault、Workspace、MetadataCache 或插件。所有其余运行服务统一由 `start()` 创建。同一 App 只接受一次有效启动。启动期间调用 `close()` 会等待启动结束，再保存并清理已创建的服务。切换 Vault 时应创建新 App。

正式启动必须由 `main.ts` 调用 `app.start({ condition })`。`condition` 只有 `local` 和 `opfs` 两种：前者使用用户授权的本地文件夹；后者使用 `cnote-vaults/<vault-name>` 下名称不重复的浏览器根目录。WebDAV/GitHub 不是 App 启动类型，而是 OPFS App 启动后加载的内置 SyncPlugin 配置。

1. 用 main 传入的 adapter 创建 `Vault`；此时不创建 MetadataCache、Workspace 或插件。
2. 创建 `VaultConfigStore`，确保 `.cnote` 和 `.cnote/plugins` 存在，并完整读取配置快照；在 UI 出现前加载 Vault 设置、主题和背景图片。
3. 把排除规则和后台扫描偏好交给 Vault，随后由 `Vault.initialize()` 扫描用户文件，建立唯一的 `fileMap`、`root` 和父子引用，同时把扫描条目暴露到 `adapter.files`。
4. 调用 `MetadataCache.create(vault, { archivePath: app.config.metadataCachePath })` 创建本 App 独占的缓存、变更日志和归档基线；工厂方法内部自动从配置位置导入 checkpoint 与 delta，调用方不负责启动导入。
5. 创建并绑定 Workspace、FileManager、CommandManager 和 SettingsRegistry，注册 App 级命令和 Ribbon。App 开始观察文件变化，并发起首次 metadata 索引。索引使用 Vault 已建立的文件树，即使设备关闭了后台扫描，也会执行这一次初始化。
6. 扫描外部插件，先加载核心插件，再按配置加载可选插件。首次索引与插件加载可以同时进行，需要完整索引的插件可等待 `whenReady()`。
7. 插件加载完成后挂载 Workspace，并通知视图布局已就绪。
8. 注册浏览器生命周期处理并启动周期维护计时器。挂载工作区时跳过额外的全库索引。支持文件观察的 adapter 每 30 分钟校验一次，其他环境每 5 分钟轮询。关闭后台扫描时只刷新当前活动文件。

`.cnote` 中同步下载的新配置不会替换正在运行的内存快照，而是在下次 App 启动时生效。

### 切换 Vault

插件或设置页通过 `App.requestVaultSwitch()` 发出请求。`main.ts` 负责：

1. 完整关闭当前 App。
2. 清除当前调试暴露和旧 App 引用。
3. 重新显示同时包含本地文件与 OPFS 的 Vault Gate。
4. 选择后创建一个全新的 App。

不要在现有 App 实例上替换 `app.vault`。Workspace、MetadataCache、插件数据和监听器都由这个 App 持有，必须随 App 一起销毁和重建。

### 关闭 App

`App.close()` 是 App 唯一的终止入口。调用方必须 `await` 它保存所有 `EditableFileView`、立即刷新 Workspace/`.cnote` 配置，并将 MetadataCache 变更导出到配置的缓存位置；落盘完成后，它再卸载插件、文件观察器、Workspace、命令、设置、MetadataCache、Vault 和 DragManager。重复调用会复用同一个关闭 Promise。App 不提供同步 `dispose()`，避免调用方在缓存尚未写完时就切换 Vault；子模块仍通过各自的同步 `dispose()`、`unload()` 或注销函数清理监听、定时器和 DOM 挂载点。

## 组件分工

| 组件 | 主要文件 | 职责 | 不应承担的职责 |
| --- | --- | --- | --- |
| 启动入口 | `src/main.ts` | 恢复上次 Vault、展示 Gate、串行关闭旧 App 并创建新 App | 文件业务、metadata 和插件逻辑 |
| Vault Gate | `src/vaultGate.ts` | 展示本地/OPFS 入口、历史记录、授权与命名创建 | 初始化 App 内部服务 |
| App | `src/App.ts` | 接受一个 adapter，按顺序组合并管理单 Vault 的 MetadataCache、Workspace、命令、设置、插件、浏览器生命周期和后台文件维护 | 具体视图渲染、远程协议实现或跨 App 全局状态 |
| Adapter 抽象 | `src/vault/adapters/VaultAdapter.ts` | 文件 I/O、扫描、能力声明、文件变化事件、`files` 扫描快照与 `watchers` 打开路径 | 解析 Markdown、持有 Workspace 或 MetadataCache 归档 |
| 本地适配器 | `src/vault/adapters/local.ts` | File System Access I/O、目录句柄历史、权限恢复、文件观察 | OPFS 命名空间和远程同步 |
| OPFS 适配器 | `src/vault/adapters/opfs.ts` | 命名 Vault、OPFS I/O、操作意图、远程清单、按需下载和待发布本地变更 | WebDAV/GitHub 协议、凭据与下载确认状态 |
| OPFS 远程源接口 | `src/vault/adapters/opfs/RemoteFileSource.ts` | 定义 OPFS 所需的远程 list/read/revision 能力 | 配置界面、协议认证或上层文件树渲染 |
| Vault | `src/vault/vault.ts` | 组合 adapter，拥有 `fileMap`、`root`、规范化父子引用和文件树更新 | 持久化 Markdown metadata |
| 文件树扫描 | `src/vault/scanFileTree.ts` | 通过 adapter 扫描目录并生成文件树批次 | metadata 解析或缓存持久化 |
| Vault 配置 | `src/vault/config.ts` | `.cnote` 配置快照、文件排除规则的解析和路径过滤 | Markdown metadata 或远程协议 |
| MetadataCache | `src/metadata/` | 对外提供 path→metadata，内部属性维护内容身份、标签出现位置与上下文、运行时双链、archive base 与 changeLog；冷重建和同步批量对账可把纯解析交给单个 Worker | 物理文件树真相或设备凭据 |
| MetadataCache 归档函数 | `src/metadata/cache/` | 以纯函数计算 checkpoint/delta、校验 hash 链；I/O 函数只通过 Vault 读写配置路径 | 持有 App 状态、IndexedDB 持久化或文件树扫描 |
| Workspace | `src/workspace/` | 左/中/右区域、Split/Tabs/Leaf 布局、View 生命周期、文件打开去重、导航、局部重绘和布局持久化 | 直接读写浏览器文件系统或渲染插件内部内容 |
| View 组件 | `src/components/` | View、FileView、EditableFileView、TextFileView、Modal、Menu、Notice 和命令面板等 UI 基础设施 | 全局 App 管理 |
| FileManager | `src/fileManager.ts` | 通过 Vault 创建、移动、重命名和删除条目，并在重命名/删除后迁移或关闭关联 Leaf | 选择文件 View、直接渲染 Leaf 或绕过 Vault 写文件 |
| PluginManager | `src/plugins/plugins.ts` | 插件加载、启停、注册清理和插件状态持久化 | 直接决定 Workspace DOM 结构 |
| Commands | `src/commands.ts`、`src/components/CommandPalette.ts` | 全局命令注册、可用性判断、快捷键分发和 `Ctrl/Cmd+P` 命令面板 | 保存插件私有配置 |
| Settings | `src/settings/` | 设置分类、控件、设备设置与 Vault 设置 | 存储同步密钥到 `.cnote` |
| Drag | `src/drag/` | 当前 App 内的拖拽 Session 和 Vault entry payload | 跨 Vault 共享运行状态 |
| Sync 插件 | `src/plugins/core/sync/` | 实现 GitHub/WebDAV 远程源、设备侧配置、三方 revision、安全拉取和 MetadataCache 归档发布边界 | 上层文件树渲染、Markdown 解析或通用文件 I/O |
| Markdown 编辑器 | `src/plugins/core/editor/` | Markdown FileView、CM6 编辑/预览、frontmatter、表格、嵌入、右键菜单和关联页面 | Vault 扫描、插件启停或同步协议 |
| Recall 插件 | `src/plugins/core/recall/` | 在 Markdown 预览状态上增加概念卡和挖空遮罩 | 定义通用 FileView mode 或持久化独立卡片数据库 |
| Bases 插件 | `src/plugins/core/bases/` | 独立处理 `.base` YAML、MetadataCache 查询、内嵌 Base 与可编辑文件视图 | Canvas 文档、文件树或额外数据库 |
| Canvas 插件 | `src/plugins/core/canvas/` | 独立处理 `.canvas` JSON、节点/连线编辑和画布视口状态 | Base 查询、Markdown metadata 或文件同步 |
| Excalidraw 插件 | `src/plugins/excalidraw/` | 注册 `.excalidraw`/`.excalidraw.md`、编辑场景并提供图片式嵌入预览 | 通用 Canvas 或 Markdown metadata |
| Projects 插件 | `src/plugins/projects/` | 从配置根目录、项目说明文件和 MetadataCache 任务生成项目汇总、过滤与进度 | 建立私有索引，或用 Tag/文件夹猜测项目状态 |

## Vault 与 MetadataCache 体系

### `Vault`

底层 adapter 是本地文件夹和 OPFS 必须遵守的存储接口，提供：

- `list/read/readBinary/write/writeBinary/stat/mkdir/rename/remove`；
- 可选的批量 `scanAll()`；
- 可选的 `startWatching()`；
- `create/modify/delete/rename/rescan` 文件变化事件；
- `files: Map<path, ScannedVaultEntry>`，保存最近一次扫描得到的文件与文件夹条目；
- `watchers: Map<path, referenceCount>`，记录当前被一个或多个 FileView 打开的路径。

适配器完成写操作后必须发布准确的变化事件。`Vault` 组合 adapter，对 App 提供统一 I/O，并维护 `fileMap` 与 `root`；MetadataCache、FileManager 和 FileView 分别订阅 Vault 事件更新语义缓存、Leaf 路径和当前文件内容，Vault 本身不直接操作这些上层对象。本地文件夹和 OPFS 都必须提供完整的逻辑 Vault：本地 adapter 的条目来自物理扫描，OPFS adapter 的条目来自“本地实体 + 持久化远程清单 + 本地离线覆盖”。上层不为两种来源实现两套文件操作。

### `Vault` 文件树

`Vault.fileMap` 是“本次扫描确认 Vault 中存在哪些路径”的结构化真相。根目录以空路径 `''` 存在，`vault.root === vault.fileMap.get('')`。每个文件和文件夹只创建一个规范对象；文件夹的 `children` 和节点的 `parent` 直接引用 `fileMap` 中的同一对象，不能复制条目。顶层节点同样直接保存在 `root.children`。

文件浏览器从 `Vault.root.children` 开始渲染，默认只生成顶层条目；用户展开文件夹后才沿该节点的 `children` 递归生成下一层。已展开的文件夹路径属于 FileTree View state，随 Workspace 布局保存和恢复，不另建文件树缓存，也不通过 MetadataCache 获取路径。

Vault 直接维护运行时文件树和 adapter 的扫描快照；它不解析或持久化 metadata。完整扫描和增量事件必须使用相同的排除规则；`.cnote` 始终排除在用户文件树之外。OPFS 可以把普通远程文件作为 `availability: 'remote'` 的逻辑条目放进相同的 `fileMap`，读取时才物化正文；`.cnote` 则始终完整保存在 OPFS。

本地变化检测分成两层：adapter 能使用 `FileSystemObserver` 时把浏览器提供的 appeared/modified/disappeared/moved 记录转换为 Vault 事件；不支持观察时由 App 周期扫描兜底。即使观察已经启用，App 也会定期完整校验，防止浏览器漏报。完整扫描只在比较后确认目录结构或文件 stat 真正变化时发送 `structure-change`/`entry-change`，不能把“扫描完成”等同于“文件树改变”。

`watchers` 不是第二份文件索引，也不保存文件内容。每个 `FileView` 打开文件时调用 `vault.watchFile(path)` 增加引用计数，切换文件或销毁时撤销；它只表示哪些路径当前被 View 使用，可供 adapter 优化观察范围和后续冲突检测策略。当前文件存在外部 `modify` 时，只读 FileView 默认重读；可编辑 FileView 不自动覆盖内存中的未保存内容。

### `MetadataCache`

`MetadataCache` 只处理已进入 `Vault.fileMap` 的文件。外部通过 `get(path)`、`has(path)`、`entries()` 和 `values()` 使用 path→metadata API，得到 frontmatter、aliases、wiki links、tags 和 list/task 等解析结果，返回值不包含 hash。内部用 path→hash 判断文件内容身份，并用 hash→metadata 共享相同内容的解析结果；当 path 对应的 hash 改变时，MetadataCache 会自动解析或复用 metadata，并同步更新 path API。

业务层只有 `MetadataCache` 一个入口，不为 path 和 metadata 分别创建 Store 服务。两者只是类内部的 typed collection：保存时先安装新 hash 对应的 metadata，再切换 path 引用，最后统一清理已无任何 path 引用的旧 hash。

反链、已解析/未解析链接、按文件名/别名查找、标签汇总以及 List 内联属性倒排表不写入归档，而是在每次启动时由基础缓存重新计算。属性倒排表使用 `key → value → Set<contentHash>`：CM6 可直接查询已有 key/value，Base 等批量视图可再把内容哈希解析为当前路径；相同内容只建立一份语义索引，但仍可返回它对应的全部文件路径。文件树需求查询 `Vault`；语义搜索、标签、反链和属性值需求查询 `MetadataCache`。不要为了取得文件列表触发 Markdown 内容解析。

Markdown 编辑器保存时会先规范化受管理的 frontmatter，并把 CM6 已解析出的 frontmatter、outlinks、tags 和 lists 与文本一起交给 `MetadataCache.writeEditorFile()`。MetadataCache 先准备内容 hash 对应的 metadata，再通过正常的 Vault `modify` 事件提交 path→metadata 和派生链接更新，从而避免对刚刚编辑的文档重复解析。编辑器修改后默认 1.5 秒延迟保存；全局 `Ctrl/Cmd+S` 会依次保存当前活动的 `EditableFileView` 并立即刷新待保存的 Workspace 布局。布局快照没有真实变化时不会更新时间戳或重复写入。

文本文件打开时，Vault 对编辑器实际读取到的内容计算一次 SHA-256；该 hash 同时作为编辑会话的保存基线，并交给 MetadataCache 校验。正文会在读取和 hash 完成后立即进入 View，MetadataCache 校验则从下一任务开始在后台执行，不阻塞首屏。启动后的首次 metadata 维护直接复用 `Vault.initialize()` 已建立的 `fileMap`，不会立刻重复扫描存储；全量 metadata 扫描每处理一个文件都会让出前台通道，已打开文件的精确快照优先提交。没有有效归档的冷重建以及同步后的批量对账会懒加载单个 Metadata Worker，把 frontmatter、链接、标签和列表等纯 Markdown 解析移出 UI 线程；普通打开、保存和少量增量变化仍在主线程按高优先级处理。Worker 不修改 Map 或 changeLog，结果返回后主线程会再次核对文件身份，再统一提交缓存和事件；浏览器不支持 Worker 或 Worker 加载失败时自动回退到相同的主线程纯解析器。缓存一致时不重复解析，不一致时以实际读取内容修正 path→metadata。Markdown 底部的双链、标签和上下文 CM6 也不参与首屏：短文档在下一帧渲染，长文档等滚动接近底部后再渲染。保存前 Vault 会在按 `vault + path` 串行的写锁中重新读取当前文件并比较基线：同一浏览器的多个 App 使用 Web Locks，不支持时使用进程内队列。外部内容已经变化时不会覆盖磁盘文件，编辑页继续保留本地内容，并在面包屑和状态栏显示“保存冲突”；没有本地修改的页面会自动载入外部版本。

MetadataCache 的运行期变化会防抖自动导出到配置路径，并持续覆盖本次 App UUID 对应的 Delta；没有新 revision 时归档算法不会重写文件。页面进入后台时立即启动 Workspace 和 MetadataCache 的并行落盘，`pagehide` 再做相同的尽力刷新，但不会在文件 View 仍可能加载时主动调用其 `save()`。切换 Vault 和主动关闭 App 才会先等待所有可编辑 View 保存完毕，再等待 Workspace 与 MetadataCache 完成，因此这些受控关闭路径能够保证最终导出。

### MetadataCache 的增量导入和导出

`MetadataCache` 内部拥有 `path` 和 `metadata` 两个 collection。每个 App 都创建全新的 MetadataCache，因此不同 Vault 自然隔离，不使用全局 Map，也不把缓存复制到 IndexedDB。hash 和 collection 不属于公开 API。

MetadataCache 创建时为本次 App 运行期生成一个随机 UUID，并把启动后的 Map 修改记录到类属性 `changeLog`。日志按 `collection + key` 合并，并使用单调 revision 防止旧导出确认误删后续修改。归档基线保存在类属性 `archiveBase`：

```ts
{
  headHash,
  tipHash,
  checkpointHash,
  generation,
}
```

`MetadataCache.save()` 先整理内部 collection，再通过 Vault 从 `App.config.metadataCachePath` 读取当前 HEAD。无状态纯函数根据 snapshot、archive base 与 changeLog 生成 delta；普通增量导出不读取完整 checkpoint。一个 App 运行期的所有导出都使用同一个 UUID 文件名，并覆盖该 Delta；因此 changeLog 在普通 Delta 导出后继续保留该运行期的累计变化。没有新 revision 时重复保存不会重写。生成 checkpoint 后，已包含的日志才会清除，同时立即生成新的 UUID，后续变化写入新的 Delta。关闭并重新创建 App 也会自然获得新的 UUID。

基线不一致时，才通过 Vault 读取 checkpoint/delta、由纯函数恢复临时记录，并重放当前 App 的累计变化。Ribbon 和设置页通过 `exportCache()` 调用同一流程并显示结果。

归档使用 HEAD、checkpoint 和 delta 文档。Checkpoint 仍以内容 hash 命名；HEAD 对每个 Delta 保存 `{ id, hash }`，其中 UUID `id` 决定可覆盖文件名，`hash` 用于内容校验。HEAD 同时记录两个 collection 的 root hash 和记录数：

```text
<App.config.metadataCachePath>/
├── HEAD.json
├── checkpoints/<hash>.json
└── deltas/<runtime-uuid>.json
```

`MetadataCache.create(vault, options)` 在创建服务时自动完成启动恢复，`App.start()` 不调用导入方法。缓存路径来自 `.cnote/settings.json` 中的 `metadataCachePath`，由文件设置页修改并保存在 `App.config`，默认 `.cnote/metadataCache`，且必须位于 `.cnote` 内。公开的 `reload()` 只用于同步插件下载了新归档后的运行期重新加载。缓存可以根据 Vault 文件重建，不提供旧格式迁移；格式不合法时通过 Vault 清理配置位置，再从本地文件重新生成。

MetadataCache 归档属于 Vault 的可同步数据。OPFS 写 checkpoint、delta 等依赖文件时不把它们分别登记成普通用户文件修改；成功更新 `HEAD.json` 后，以 `{ root, headHash, generation, localRevision }` 登记一条归档级待同步变化。同步端必须先发布依赖文档、最后发布 HEAD，并在确认精确的 `localRevision` 后清除记录。这样自动导出的缓存会被同步，同时不会把一条逻辑归档拆成若干相互冲突的普通文件。

稀疏 OPFS 的后台 MetadataCache 重建会跳过尚未物化的 `remote` 文件，避免为了验证缓存下载全部正文。它使用已经同步到 `.cnote/metadataCache` 的 path→hash 与 hash→metadata；文件真正打开并下载后，正常的 Vault 事件才触发内容校验和必要的重新解析。

## 配置和数据存放位置

不同数据必须按照生命周期和安全属性选择存放位置：

| 数据 | 存放位置 | 是否随 Vault 迁移 | 说明 |
| --- | --- | --- | --- |
| Workspace 布局 | `.cnote/workspace.json` | 是 | 由 `VaultConfigStore` 预加载并延迟刷新 |
| 外观与主题扩展 | `.cnote/appearance.json` | 是 | UI 挂载前读取；保存基础主题、自定义变量、当前背景路径和透明度 |
| 背景图片 | `.cnote/backgrounds/*` | 是 | 设置页选取后通过 Vault 复制；保留多张图片供后续切换 |
| 可选插件启停 | `.cnote/community-plugins.json` | 是 | 核心插件不在此列表中 |
| Vault 设置 | `.cnote/settings.json` | 是 | 包含文件排除规则和 `metadataCachePath`；运行期保存在 `App.config` |
| 插件数据 | `.cnote/plugins/<plugin-id>/data.json` | 是 | 通过 `Plugin.loadData/saveData` 访问 |
| path→metadata 运行缓存 | 当前 App 的 Map | 否 | 按 App/Vault 隔离，关闭 App 后释放；hash 不对外暴露 |
| MetadataCache 归档 | `App.config.metadataCachePath` | 是 | 默认 `.cnote/metadataCache`；启动恢复、增量导出和跨设备同步 |
| 同步配置、Token 和密码 | `cnote-sync` IndexedDB 的 `config` | 否 | 由同步插件独占，只属于当前浏览器，禁止写入 `.cnote` |
| 已确认下载状态 | `cnote-sync` IndexedDB 的 `download-revisions` | 否 | 由同步插件按路径保存 `base/local/remote revision`，用于变更判断和冲突保护 |
| 待发布本地变更 | `cnote-opfs-state` IndexedDB 的 `pending-file-changes` | 否 | OPFS 本地 set/remove 的合并日志；远程下载不会写入 |
| 待发布 MetadataCache 归档 | `cnote-opfs-state` IndexedDB 的 `pending-archive-changes` | 否 | 按归档根目录合并，只在新 HEAD 落地后记录 head hash、generation 和本地 revision |
| 远程文件清单副本 | `cnote-opfs-state` IndexedDB 的 `remote-file-catalogs` | 否 | 让 OPFS 离线恢复完整逻辑文件树；不保存正文 contentHash，丢失后可从远程重建 |
| OPFS 恢复意图 | `cnote-opfs-state` IndexedDB 的 `operation-intents` | 否 | 保证中断的 write/rename/remove 可以在下次打开时恢复 |
| 最近本地目录句柄和上次 Vault | `cnote` IndexedDB | 否 | 用于启动恢复和 Gate 历史列表 |
| 设备显示/扫描偏好 | `localStorage` | 否 | 不应改变 Vault 在其他设备的行为 |

`VaultConfigStore` 在内存中提供同步的 `StorageLike` 快照，底层异步写回 `.cnote/*.json`。需要跟随 Vault 的新配置应接入它；凭据、权限句柄和纯设备偏好不得接入它。

### 保存与服务生命周期约束

- `EditableFileView.prepareClose()` 保存后检查脏数据和冲突；失败时拒绝关闭。关闭标签、切换工作区、替换视图与插件卸载会先进行该检查，保留无法保存的编辑器；关闭 App 失败后可处理冲突并重试。
- `PluginManager.disable()` 和 `disposeAll()` 为异步方法，调用方必须等待结果。并发启用同一插件共享一次初始化；加载期间禁用会取消激活并清理注册项。全部卸载按实际加载顺序的逆序执行；清理异常单独记录，不中断其他清理。当前插件禁用前会保守地检查所有编辑页，避免撤销扩展时破坏未保存内容。
- `VaultConfigStore.flush()` 会排空写入期间新产生的配置修改，完成才代表最新快照已落盘；写入失败保留待保存数据并报告错误。
- 普通文件内容修改仅刷新目标文件 stat，保留文件树节点；并发全量重建请求合并，扫描期间发生的新变更会再校验一轮。新增、删除、重命名等结构变更仍使用全量校验兜底。
- 公共标签解析放在 `lib/cm6`，元数据缓存通过 `export-status` 事件报告导出结果，由 App 展示通知。TypeScript 启用 `strict`。

### Workspace 主题配置

主题采用“内置主题 + 覆盖变量”模型。`src/theme.ts` 负责读取、保存和应用当前外观，`src/themeExtension.ts` 定义允许扩展的变量、默认 Workspace 尺寸以及主题文件格式。内置主题提供深色、云白、深海蓝、松林绿、蔷薇雾、暖纸和高对比七组完整配色；用户在外观设置中修改的颜色、字号、正文宽度、Ribbon、标签栏、状态栏、圆角和分隔条尺寸只作为覆盖值保存。

工作区采用圆角面板和轻玻璃导航/浮层，材质样式集中在 `src/workspace/materials.css`。参考 [VS Code Modern UI](https://code.visualstudio.com/updates/v1_129#_modern-ui-preview-experimental) 的工作区层级和 [Apple Liquid Glass](https://developer.apple.com/design/human-interface-guidelines/materials) 的导航材质，使用网页 CSS 实现半透明、模糊和高光效果。正文不添加模糊。进入「设置 → 外观 → 主题扩展」可实时局部调整以下变量，保存到当前 Vault 并随主题 JSON 导入导出：

| 变量 | 默认值 | 可调范围 |
| --- | --- | --- |
| `--workspace-panel-radius` | `14px` | 0–28px，面板圆角 |
| `--workspace-popover-radius` | `16px` | 0–28px，菜单/对话框圆角 |
| `--workspace-panel-gap` | `6px` | 0–16px，工作区外缘留白 |
| `--workspace-glass-blur` | `20px` | 0–32px，导航/浮层模糊 |
| `--workspace-glass-opacity` | `88%` | 70–100%，玻璃底色不透明度 |
| `--workspace-content-opacity` | `92%` | 0–100%，背景图片上方的正文底色 |
| `--workspace-sidebar-opacity` | `86%` | 0–100%，背景图片上方的侧栏底色 |
| `--workspace-shadow-opacity` | `18%` | 0–40%，阴影浓度 |
| `--workspace-motion-duration` | `160ms` | 0–300ms，控件反馈动效 |

例如只在主题包的 `values` 中加入 `"--workspace-glass-opacity": "100%"` 和 `"--workspace-panel-radius": "8px"`，其他样式继续沿用当前基础主题。模糊、阴影和动效分别设为 0 即可关闭。旧版主题包保持兼容；恢复默认清除覆盖值。高对比主题、系统减少透明度/增强对比偏好和不支持背景模糊的浏览器使用实色材质；减少动态效果时关闭新增动效。

背景图片、正文底色、侧栏底色与导航玻璃的不透明度独立控制。背景图片不透明度仅影响图片本身；正文默认 92%、侧栏默认 86% 的底色用于隔开图片和文字，设为 100% 完全遮住内容区后方的图片。正文底色只绘制一次，编辑器内层不重复叠加透明底色；未设置图片时沿用实色主题，高对比或减少透明度偏好下内容区保持实色。

主题可导出为 `*.cnote-theme.json`：

```json
{
  "version": 1,
  "name": "我的主题",
  "baseTheme": "dark",
  "values": {
    "--color-accent": "#7f6df2",
    "--workspace-content-width": "960px"
  }
}
```

导入时只接受 `themeExtension.ts` 中声明的变量及其合法取值，不允许主题文件注入任意 CSS、外部 URL 或选择器。恢复默认会清空覆盖值并重新使用当前内置主题，不影响独立配置的背景图片。新增可编辑变量时，应同时补充变量声明、校验范围、CSS 默认值和主题测试；Workspace 组件应消费 CSS 变量，不直接读取外观配置。

背景图片不以内嵌 Data URL 写入 `appearance.json`。用户选择图片后，App 通过当前 Vault 将二进制复制到 `.cnote/backgrounds/`，重名时生成不重复文件名；`appearance.json` 只记录当前选中的内部路径。App 启动时读取该文件生成临时浏览器显示地址，切换图片或关闭 App 时释放旧地址。设置页会枚举目录中已保存的图片，关闭背景只取消当前选择，不删除原文件。

## Workspace 与 View

Workspace 的数据模型位于 `src/workspace/model.ts`，以 `SplitNode -> TabsNode -> LeafNode` 表示布局。`Workspace` 负责改变模型和分发事件，`mountWorkspace()` 负责 DOM 渲染与交互，`WorkspaceLeaf` 是 View 可使用的受限运行时桥。

### 布局、Leaf 与文件打开

Workspace 划分为 `left/main/right` 三个 region。每个 region 保存自己的 Split/Tabs/Leaf 树、宽度和折叠状态；侧栏拖到折叠阈值以下会直接隐藏。状态栏属于整个 Workspace 壳层并固定在应用窗口右下角，可显示布局“正在保存／已保存”状态。布局渲染器根据 `LayoutChange.parts` 只更新受影响的 region、Ribbon 或状态栏，插件 View 内部的局部状态变化不应要求 Workspace 重建整个 Leaf。

打开文件统一调用 `Workspace.openFile(path, target?)`：

- 先从扩展名注册表选择 View type；
- 如果任意 Leaf 已经打开同一路径，直接激活该 Leaf，不创建重复标签；
- 普通点击只在当前可见的页面中查找同一 View type、未固定且已保存的可导航 Leaf，包含所有分屏及展开侧栏中各标签组当前展示的页面；优先当前活动页，其次最近获得焦点的可见同类型页。后台标签及折叠侧栏中的页面不参与替换。文件树、搜索等工具页获得焦点不影响查找其他可见文件页。没有符合条件的页面时复用可见空白页或新建标签；不同类型、未保存、正在保存或有保存冲突的页面不会被自动替换。也可以显式要求新标签、右侧分屏或指定 `WorkspaceLeaf`；
- 文件重命名和删除由 FileManager 监听 Vault 事件，分别迁移 state 中的路径或关闭对应 Leaf。

同类型文件切换保留 View 实例和前进/后退历史。Markdown 保留 CM6 EditorView，仅安装新文件的 EditorState，重置撤销历史、选区和滚动位置；加载正文不会触发自动保存，也不会把上一份文件的撤销内容带入下一份文件。未保存或正在保存的编辑器不参与后台 View 缓存淘汰。

创建/关闭 Leaf、切换活动标签、固定、分屏、拖动和侧栏尺寸变化都会立即更新内存布局，并经 `VaultConfigStore` 的 300ms 防抖保存到 `.cnote/workspace.json`。`Workspace.save()` 会先从所有已实例化 View 抓取最新 state，再立即 flush；App 在 `pagehide` 和 `close()` 时调用它。文件内容保存不走这条布局通道。

新增内容展示通常应当：

1. 实现 `View`、`ItemView` 或 `FileView` 子类；需要保存的文本格式优先继承 `TextFileView`。
2. 在插件 `onload()` 中使用 `registerView()` 注册 View factory。
3. 文件类型还需通过 `registerFileViewType()` 建立扩展名到 View type 的映射。
4. 通过 `Workspace.openFile()`、`createLeaf()` 或插件 API 打开，不直接修改布局 DOM。
5. 在 View 卸载时释放编辑器实例、事件监听和其他资源。

Workspace 的持久状态只保存可序列化布局和 View state；临时 DOM、编辑器实例、导航栈等运行时对象不能写入配置。

### FileView 状态与嵌入

文件视图的继承层次是 `View -> ItemView -> FileView -> EditableFileView -> TextFileView`。`.base` 和 `.canvas` 都是 Vault 中的文本文件，因此各自由独立核心插件注册，并使用 `TextFileView` 统一处理读取、dirty 状态、延迟保存、关闭前保存和错误提示。Base 文件只保存 YAML 查询与视图配置；当前选择的 Base 视图和源码面板开关保存在 leaf state。Canvas 文件只保存 JSON Canvas 的 nodes/edges；平移、缩放和选择状态属于 Workspace，不写回 `.canvas`。

文件类型仍通过普通的 `registerView()` 注册唯一 factory，`registerFileViewType()` 只建立扩展名到 View type 的映射。Workspace 不保存“编辑 factory”和“预览 factory”，也不负责生成文件页面里的 DOM；插件创建的同一个 View 实例根据 state 自己选择渲染方式。

所有 `FileView` state 都显式包含 `mode` 与 `embedded`。只读 `FileView` 始终归一化为 `{ mode: 'view' }`，但既可以作为普通标签页，也可以用 `{ embedded: true }` 嵌入其他页面。`EditableFileView` 默认 `{ mode: 'edit', embedded: false }`，并支持在 `'edit'` 与 `'view'` 间切换。标签页右键“预览模式”只更新当前 Leaf state 并调用同一实例的 `setState()`；进入预览前先保存，路径、Viewport 和插件自定义 state 均继续保留。

Markdown `![[path]]` 根据扩展名找到已注册 factory，创建一个不进入布局树的临时 View，并传入 `{ path, mode: 'view', embedded: true }`；嵌入销毁时同时释放该 View。Markdown 的标题或块引用仍由只读 CM6 截取指定片段，路径没有扩展名时只补全为 `.md` 后解析。Markdown、Base、Canvas 与 Excalidraw 都在各自插件内部响应模式变化；PDF、图片等不可编辑类型只需实现 `FileView`。

### Markdown 编辑器

Markdown 使用同一个 `MarkdownView` 承担编辑和预览，由 state 的 `mode` 决定创建可编辑 CM6 还是只读 CM6。主要扩展包括：

- frontmatter 解析、隐藏和保存前格式化；
- 标题、列表/任务、wiki link、标签、代码语言和 Markdown 快捷输入；任务内联字段默认提供 `area`、`project`、`due`、`completion`、`priority`，并从 MetadataCache 的属性倒排表补全已经使用过的自定义 key 和 value；
- `[[...]]` 补全、链接解析和 Vault 文件拖入编辑器；
- `![[...]]` Markdown 标题/块嵌入、图片嵌入，以及 Base、Canvas、Excalidraw 等已注册 FileView 的只读嵌入；
- 可视化 Markdown 表格编辑，支持单元格输入、行列增加/删除/排序和仅在表格组件内部生效的 Pointer Events 行列拖动；左上角按钮可临时切回原始文本；
- 编辑器右键菜单的插入、格式和剪贴板分区，以及插件命令扩展点；
- 正文底部按文件折叠地展示正向链接、反向链接和相同标签页面；相同标签按标签分组，正文 `#tag` 像双链一样展示所在行上下文，只有 frontmatter `tags` 而没有正文引用时只显示文章条目，没有内容的分区自动隐藏。

文件标题只在 Markdown View 中显示，省略 `.md` 后缀并可原地重命名；实际操作调用 `app.fileManager.renameEntry()`。面包屑和文件名点击通过 File Explorer 插件公开的 `revealPath()` 定位文件树，不通过全局广播猜测 UI 状态。导航栏同时显示“已修改”或正在保存图标。

### Recall 回忆模式

Recall 不是 `FileViewMode` 的第三个值，而是 Markdown 预览的附加 state：`{ mode: 'view', recall: true }`。启用时强制进入预览；关闭 Recall 后仍停留在普通预览。标签页右键菜单提供专门的 `tab-menu-mode` 插件区域，当前顺序是“预览模式 → 回忆模式 → 分屏”，普通 `tab-menu` 扩展仍位于后面的标签操作区域。

当前支持两种行内语法：

```md
concept :: definition
需要回忆的 ==关键词==
```

概念卡遮罩 `::` 后的定义，挖空卡遮罩 `==...==`；点击遮罩显示答案，再点击 `::` 标记或已显示的挖空内容重新遮挡。YAML frontmatter、围栏代码和行内代码不会生成 Recall 项。Recall 通过 Markdown 编辑器的动态 CM6 扩展注册表装卸，不创建单独的文件格式或卡片数据库。

### 文件浏览器

文件浏览器直接从 `Vault.root.children` 开始递归渲染，文件夹是否展开保存在该 FileTree Leaf 的 `expanded` state 中。点击整行展开/收起文件夹，箭头只是状态提示；Markdown 文件名隐藏 `.md` 后缀。文件操作使用右键菜单，不在 hover 时增加浮动按钮，因此移动鼠标不会改变条目宽度或触发整棵树重绘。

新建文件的内联输入有同目录不重复的默认名称；没有后缀时自动补 `.md`，成功、失焦或按 Escape 后关闭输入。Base、Canvas 和 Excalidraw 插件通过 `file-menu` 在同一右键菜单注册各自的创建命令。拖拽 payload 只序列化 `{ kind, name, path }` 这样的稳定描述，不序列化带 `parent/children` 循环引用的 VaultNode。

## 插件体系

插件基类和运行管理器位于 `src/plugins/plugins.ts`。每个插件类需要静态 `manifest` 并继承 `Plugin`：

```ts
export class ExamplePlugin extends Plugin {
  static readonly manifest = {
    id: 'example',
    name: 'Example',
    description: 'Example plugin',
    defaultEnabled: true,
  }

  async onload(): Promise<void> {
    this.registerView('example-view', (leaf) => new ExampleView(leaf))
    this.addCommand({
      id: 'open',
      name: 'Open example',
      callback: () => this.app.openViewTab('example-view', 'Example'),
    })
  }
}
```

插件可以注册 View、Ribbon、命令、设置页、文件扩展名、CodeMirror 扩展、编辑器右键菜单和跨插件 API。`addCommand()` 会自动把命令 id 变成 `<plugin-id>:<command-id>`；`registerEditorExtension()` 和 `registerEditorContextMenuCommand()` 通过 Markdown Editor 插件公开的 API 安装扩展。注册方法会把清理函数挂到 `Component`，禁用插件或切换 Vault 时统一撤销。

Markdown 编辑器右键菜单也使用插件注册点。`section` 可以是 `insert`、`format`、`clipboard` 或 `root`；命令 id 会自动加上插件 id 前缀，并在插件卸载时注销。回调上下文提供当前 `EditorView`、Leaf、文件路径、右键位置和选区快照：

```ts
this.registerEditorContextMenuCommand({
  id: 'insert-callout',
  name: '插入 Callout',
  section: 'insert',
  order: 80,
  check: ({ view }) => !view.state.readOnly,
  run: ({ view }) => {
    view.dispatch(view.state.replaceSelection('> [!note]\n> '))
    view.focus()
  },
})
```

插件分为两组：

- 核心插件：每次启动无条件加载，不在设置页显示且不可禁用。
- 可选插件：由 `.cnote/community-plugins.json` 保存启停状态，默认行为由 `manifest.defaultEnabled` 决定。

每个插件在自己的目录提供 `plugin.ts`，默认导出注册函数。例如 `src/plugins/example/plugin.ts`：

```ts
import type { App } from '../../App.ts'
import { ExamplePlugin } from './example.ts'

export default function register(app: App): void {
  app.registerPlugin(ExamplePlugin, { order: 100 })
}
```

`src/plugins/discoverPlugins.ts` 使用 Vite 的 `import.meta.glob('./**/plugin.ts', { eager: true })` 自动发现这些入口。新增打包内插件只需新增目录和入口，不再修改 `App.ts` 或中央插件列表；发布新插件仍需重新构建应用，这不是任意远端脚本的动态安装机制。

`app.registerPlugin()` 在 `App.start()` 之前登记插件定义，不直接执行 `onload()`。选项包括 `core`（默认 false）、`order`（默认 0，组内升序，同序按 id）和 `conditions`（可选 `['local']` / `['opfs']`，省略时适用两者）。核心插件先加载，可选插件随后加载；依赖编辑器 API 的插件须排在 Markdown Editor 之后。重复 id 或启动后注册会报错。注册表属于各自的 App，切库时新建，不使用全局 App 单例。运行期的启停与清理由 `PluginManager` 继续负责；直接创建 App 的调用方也应在启动前调用入口或自行注册。

当前各插件入口声明的实际注册如下：

| 类型 | 插件 | 主要能力 |
| --- | --- | --- |
| 核心 | Markdown Editor | `.md` 编辑/预览、CM6 扩展注册表和编辑器右键菜单注册表 |
| 核心 | Recall | Markdown 预览上的概念卡/挖空回忆状态和 `recall:toggle-mode` 命令 |
| 核心 | Bases | `.base` FileView、Base 代码块和新建命令 |
| 核心 | Canvas | `.canvas` FileView 和新建命令 |
| 核心 | Backlinks | 跟随最近活动 Markdown 文件的右侧双链 View |
| 核心 | File Explorer | `Vault.root` 文件树、文件菜单和 `file-explorer` 定位 API |
| 核心 | Image/PDF Viewer | 常用图片格式与 PDF 的只读 FileView |
| 核心 | Search / Tags | 全库搜索、标签汇总和标签交互 |
| 核心 | Excalidraw | `.excalidraw`、`.excalidraw.md` 编辑/预览和新建命令 |
| 核心 | Templates / Daily Notes | 模板插入与按日期打开或创建日记 |
| OPFS 核心 | Sync | 仅 OPFS 启动条件加载的 GitHub/WebDAV 拉取插件 |
| 可选 | Recent Files | 最近打开文件列表 |
| 可选 | Calendar | 从 metadata 和外部接口汇总的日/周/月日历；日页面含提醒、外部日程与前后日切换 |
| 可选 | Tasks | 汇总 MetadataCache 的 Markdown 任务；按状态、关键词、路径、标签和 List 内联属性过滤，支持截止/完成日期正序与倒序、每页 50 项分页和持久化过滤方案 |
| 可选 | Projects | 读取项目根目录的一级子文件夹和项目说明文件，按状态、Area、Tag 过滤，汇总截止日期、修改时间和任务进度 |
| 可选 | Global Graph | MetadataCache 驱动的全局双链图 |

编辑模式下，`.base` 文件和 Markdown 的 `base` 代码块均提供「添加视图」和「过滤条件」按钮。「添加视图」支持命名并选择表格或列表，创建后自动切换；名称不能为空或与已有视图重复。新视图继承全局过滤条件，不复制其他视图的条件，配置保存至 YAML 的 `views` 列表。可以选择「所有视图」或「当前视图」，通过属性、比较方式和值添加条件，组合 AND / OR / NOT 条件组；笔记属性使用 `note.type` 等名称，支持属性建议及文本、数字、布尔值。点击「应用过滤」后写回 Obsidian Bases 格式的 YAML（全局 `filters` 与 `views[].filters` 同时生效），并走原有保存流程；取消不修改文件。代码块修改支持编辑器撤销。复杂表达式保留为可编辑的表达式，不会自动改写成简单条件；阅读模式不显示修改入口。此功能沿用现有查询引擎，尚不代表完整支持 Obsidian 的全部函数。

核心插件的数组顺序也是依赖顺序。Markdown Editor 必须先加载并发布扩展注册 API，Recall 和 Bases 才能注册其 CM6 扩展；Sync 只有当前 `startCondition === 'opfs'` 才加入核心插件列表。

### 命令与菜单扩展点

`CommandManager` 在 `document` 捕获阶段统一处理快捷键，命令可以用 `checkCallback(true)` 动态判断当前上下文是否可用。内置全局快捷键包括：

| 快捷键 | 行为 |
| --- | --- |
| `Ctrl/Cmd+P` | 打开命令面板，按名称或 id 过滤所有当前可用命令 |
| `Ctrl/Cmd+S` | 立即调用活动 `EditableFileView.save()` |
| `Ctrl/Cmd+,` | 打开设置 |
| `Alt+W` | 关闭当前 Leaf；浏览器保留的 `Ctrl/Cmd+W` 不作为网页快捷键 |

Workspace 公开三类菜单事件：`file-menu` 用于文件树条目，`tab-menu-mode` 用于预览/回忆等 View 模式，`tab-menu` 用于普通标签操作。编辑器内部菜单单独走 Markdown Editor API，避免其他插件直接依赖具体 `MarkdownView` 实现。

Markdown 编辑器右键菜单的“更改格式”只替换每行的块格式标记，保留原有空格或 Tab 缩进。无序列表、有序列表、任务列表、正文、标题和引用之间切换时不会把嵌套层级移到行首；转换已有任务时会完整移除原复选框状态，再写入目标格式。

开发服务器运行时，通用 `Events.trigger()` 会把每一次 Cnote 事件通知输出到浏览器 Console，格式为 `[cnote:event] <来源类> <事件名> listeners=<数量> ...参数`；即使当前没有监听器也会记录，便于追踪事件链。生产构建会移除该行为。这里仅覆盖 Cnote 类型化事件总线，不记录浏览器原生 DOM 事件。

如果插件需要跨设备数据，使用 `loadData/saveData`；Tasks 的过滤方案就保存在 `.cnote/plugins/tasks/data.json`，跟随 Vault 同步。每个方案完整保存完成状态、关键词、路径、标签、多个 `key/value` 属性条件和排序方式，Ribbon 或 `tasks:open` 命令打开的 TaskView 可以直接切换。属性条件的 key/value 和标签直接使用 MetadataCache 的运行时汇总提供浏览器自动补全，文件或路径条件则直接使用 `Vault.fileMap` 中的文件与文件夹条目；路径和标签候选都逐层展示，初始只列顶层，输入父级和 `/` 后才列下一层。多标签补全只替换当前输入项并保留前面的标签。缓存或文件树变化后同步刷新建议，不建立 Tasks 私有索引。如果数据包含 Token、密码、目录句柄或只对本设备有效，应建立按 `vault.cacheKey` 隔离的设备存储。

### 项目插件

独立的“文件夹笔记”（`folder-notes`）插件支持点击文件树中的文件夹名称打开 `<文件夹>/<同名>.md`，包括尚未下载的远端笔记；点击左侧箭头仍展开/折叠，没有同名笔记时点击名称也按原行为展开。文件夹右键“设为项目文件夹”会创建同名 Markdown，或更新已有笔记的 YAML 为 `type: project`、`status: active`，保留其他字段和正文。无效 YAML、未保存修改或保存冲突会阻止更新并显示提示。关闭该插件即可恢复文件夹原有点击行为，Projects 插件继续独立保留。

Projects 是独立的可选插件，但不建立自己的项目或任务索引。它每次从 `Vault.getFolders()` 取得实际目录结构，从 `MetadataCache.values()` 取得项目 frontmatter、Tag 和 List 任务，再用纯查询函数生成 Project View。默认项目根目录是 `200-Projects`，可以在设置的“项目”页配置多个相对 Vault 的根目录；设置和当前过滤条件保存在 `.cnote/plugins/projects/data.json`。

每个项目根目录的一级子文件夹都会成为候选。插件依次查找文件夹范围内声明 `type: project` 的 Markdown、文件夹直属的同名 `.md` 和 `README.md`；找到说明文件才是正式项目，没有找到时仅显示为“未配置候选”。位于配置根目录之外、但显式声明 `type: project` 的 Markdown 也会作为独立项目出现。项目身份不由 Tag 决定。

项目状态在内部始终归一化为 `active`、`planning`、`on-hold`、`completed` 和 `archived`，Project View 和过滤器只依赖这五种稳定语义。默认从 frontmatter 的 `status` 属性读取相同英文值；插件设置可以修改状态属性 key，并分别设置五种内部状态对应的外部 value。例如把 key 改成 `项目状态`，把五个 value 改成 `进行中`、`计划中`、`暂停`、`已完成`、`已归档` 后，项目文件可以写 `项目状态: 进行中`。五个外部值必须非空且互不重复；缺少状态或值无法识别的正式项目按 `planning` 展示。

任务先读取 List 内联字段 `[project:: [[项目名]]]`，通过 MetadataCache 的链接解析和项目别名匹配；显式引用无法解析时留在“未归属任务”，不会再按目录猜测。没有 `project` 字段的任务才按所在项目文件夹自动归属。Project View 默认只展示 `active` 项目，可按状态、Area、Tag 和关键词过滤，按截止日期正序/倒序、任务进度、最近修改或名称排序；点击项目首页和任务统一通过 `Workspace.openFile()` 打开，点击文件夹通过 File Explorer 的 `revealPath()` 定位。

Project View 使用“总览卡片 → 单项目详情”的两级结构，当前项目和详情页签保存在该 Leaf 的可序列化 state 中。项目详情分为：

- 项目文件：项目首页、项目文件夹内的全部文件，以及在 frontmatter 中通过 `project: "[[项目]]"` 或 `projects` 数组显式归属的外部 Markdown；显式属性优先于所在文件夹，多项目数组可以让同一文件进入多个项目。
- 项目任务：继续复用 MetadataCache 中的 List 任务，未完成任务优先，再按 `due` 从早到晚显示。
- 相关提及：项目成员指向外部文件的直接正向链接，以及外部 Markdown 指向任一项目成员的直接反向链接；日期文件中的反向链接，以及日期文件里通过 `[project:: [[项目]]]` 归属的任务标记为“日记动态”。任务属性中的嵌套双链不依赖普通 outlinks 解析。项目成员之间的内部链接不会重复显示，也不会递归追踪链接的链接。

详情中的文件、任务和提及都通过 `Workspace.openFile()` 打开来源或目标文件。成员关系、任务关系和直接提及均在纯查询过程中即时生成，Projects 不持久化第二份关系索引。

项目文件按“Markdown 文档 → 折叠的代码文件夹 → 其他附件”的顺序展示；代码目录内的 Markdown 也保持独立并置于最前，不会被代码分组隐藏。某个目录直接包含 `src/` 或工程标记文件时，该目录就是代码根。支持的常见标记包括 JavaScript/TypeScript 的 `package.json`，Python 的 `requirements.txt`、`pyproject.toml`、`Pipfile`、`setup.py`，C/C++ 的 `CMakeLists.txt`、`Makefile`、`meson.build`，Java/Kotlin 的 `pom.xml` 与 Gradle 文件，以及 Go、Rust、.NET、PHP、Ruby 的常见工程文件。折叠项用独立的彩色语言徽标显示推断类型，文件夹名称保持正文颜色；混合工程可以并列显示多个语言徽标。项目中可以识别多个嵌套前端/后端工程，父代码根已经覆盖的子根不会重复展示。未处于代码根内的常见源码、脚本、样式、配置、`Dockerfile`、`Makefile` 和 `.gitignore` 等文件会归入“其他代码文件”。分组可在 Cnote 文件树中定位，也可唤起 VS Code 打开对应代码根目录。后者需要在“设置 → 项目”填写当前 Vault 的本机绝对路径；配置按 `vault.cacheKey` 隔离并只保存在当前浏览器，不写入 `.cnote`、不会同步。浏览器的 File System Access 句柄和 OPFS 都不公开真实系统路径，因此普通网页不能可靠地直接唤起系统文件管理器；若以后需要该能力，应由桌面宿主提供受控的本机打开接口。

## 同步插件现状

同步能力位于 `src/plugins/core/sync/`，只在以 `opfs` 条件启动的 App 中加载。未配置同步时，OPFS Vault 仍然完全离线可用。插件的 WebDAV 账号/密码、Bearer Token 或 GitHub Token 从当前 OPFS Vault 的设备侧配置读取；GitHub 公开仓库可以不填写 Token。当前同步只读取远程文件，并把下载内容写入 main 已创建或打开的命名 OPFS 根目录。

远程协议实现 `RemoteFileSource`，并由 SyncPlugin 注入 `OpfsVault`。Vault 和 MetadataCache 不依赖 GitHub/WebDAV。OPFS 把最新远程清单持久化到设备侧 IndexedDB，重开后即使离线也能恢复完整逻辑文件树；本地没有某个已知远程普通文件时，`read/readBinary` 才按需下载该文件。`.cnote` 是启动和跨 Adapter 可移植状态，仍完整下载到 OPFS。

当前同步模型是安全优先的单向拉取：

1. WebDAV 或 GitHub provider 获取远程完整文件列表。
2. 校验路径、重复项、revision 和文件大小。
3. 把普通远程文件写入持久化清单而不下载正文；`.cnote` 的依赖文件优先下载，MetadataCache `HEAD.json` 最后下载。
4. 同步插件使用 IndexedDB 的下载确认状态和 OPFS 待发布日志比较 revision。远程下载不会形成用户修改；普通文件通过 `read/readBinary` 物化后也仍是干净副本，只有 `write/rename/remove` 才形成离线修改。
5. 远端变化且本地没有修改时，只更新远程占位状态，或在文件已经物化时刷新本地副本；本地和远端都变化时保留本地并报告冲突。远端缺失不会自动删除本地文件。
6. 下载结束后让 Vault 刷新完整逻辑 `fileMap`，再调用 MetadataCache `reload()` 并以 Worker 优先模式对账。远程未物化文件仍会跳过，不触发按需下载；只有本地已有且确实失效的 Markdown 才进入 Worker，运行时双链由导入和对账后的基础缓存重建。

OPFS 的普通 write/rename/remove 会把文件级 set/remove 合并到自己的 `pending-file-changes`；远程下载不写该日志。MetadataCache 自动导出则写入 `pending-archive-changes`，后续上传必须将整个归档作为一个发布单元处理。当前明确不做：上传、删除本地独有文件、根据远程缺失删除文件、自动解决内容冲突。扩展同步协议时应实现 `RemoteFileSource`，且凭据和下载确认状态必须保留在同步插件的设备侧存储。

## 目录结构

```text
src/
├── main.ts                 # 浏览器入口与 App/Vault 切换
├── App.ts                  # 单 Adapter/单 Vault 运行实例与组合根
├── vaultGate.ts            # Vault 选择和历史记录 UI
├── vault/                  # Vault 整体、Adapter 抽象、配置与内部树扫描
├── metadata/               # MetadataCache、内存 Map、变更日志与增量归档
├── workspace/              # 布局模型、运行时、渲染和交互
├── theme.ts                # 内置主题、外观持久化与运行时应用
├── themeExtension.ts       # 可扩展变量、主题包导入导出与校验
├── components/             # View 层次、菜单、Modal、Notice 与命令面板
├── plugins/
│   ├── plugins.ts          # Plugin 基类与 PluginManager
│   ├── core/
│   │   ├── editor/         # MarkdownView、CM6 注册表、表格、嵌入和菜单
│   │   ├── recall/         # 回忆语法、遮罩扩展和菜单/命令
│   │   ├── bases/          # .base 文档、查询和 FileView
│   │   ├── canvas/         # .canvas 文档和 FileView
│   │   ├── sync/           # OPFS 的 GitHub/WebDAV 单向拉取
│   │   └── ...             # 文件树、双链、标签、搜索、预览等核心插件
│   ├── tasks/              # MetadataCache 任务汇总、过滤方案和 TaskView
│   ├── projects/           # 项目发现、任务归属、持久过滤和 ProjectView
│   └── ...                 # Calendar、Excalidraw、图谱等独立插件
├── settings/               # 设置注册、控件和持久化策略
├── lib/
│   ├── cm6/                # 与具体插件解耦的 Markdown 解析字段和工具
│   └── db/                 # 通用 IndexedDB 打开、关闭、request 与 transaction 生命周期
├── drag/                   # 拖拽 Session
├── fileManager.ts          # 文件操作用例层
├── commands.ts             # 命令与快捷键
└── events.ts               # 类型化事件基础设施

test/                       # 与 src 模块对应的 Node 测试
```

## 后续开发约束

- 新增存储后端时，实现 `VaultAdapter`，为每个实际 Vault 提供稳定且唯一的 `cacheKey`，并补齐读写、事件、扫描和观察能力测试；不要复制一套新的 `Vault`。
- 不要直接从 View 或插件操作 `FileSystemDirectoryHandle`；所有文件变更必须经过 `Vault`。
- 不要把 MetadataCache 的 path 或 metadata 写入 IndexedDB。通用数据库生命周期放在 `lib/db`；业务表定义和数据校验留在对应的 Vault adapter 或插件中。
- path/metadata Map、change journal、归档基线和 Vault 文档读写都属于 `MetadataCache`；不要重新引入 App 级数据库或独立归档服务。
- 修改归档 HEAD 时必须同时维护 `headHash/tipHash/checkpointHash/generation` 基线；仅比较 checkpoint 无法区分共享 checkpoint 的不同 delta 链。
- 不要把 Token、密码、授权句柄写入 `.cnote`，也不要通过同步插件上传这些数据。
- 修改文件排除规则时，必须同时覆盖完整扫描和增量文件树更新路径。
- 同步写入后要让 Vault 事件、MetadataCache 和打开的 View 收敛，不能只更新远程 catalog。
- 新增插件注册点时必须返回或登记清理函数，保证禁用插件和切换 Vault 后没有残留监听。
- 插件内部 UI 更新优先使用自己的 DOM/CM6 state；只有 Split/Tabs/Leaf 或外围区域发生变化时才触发 Workspace layout render。
- 任何写入 Workspace state 的对象都必须是可 JSON 序列化数据；VaultNode 含有 `parent/children` 循环引用，只能转换成稳定的 path 描述后用于 state 或拖拽 payload。
- 新增文件打开入口时统一调用 `Workspace.openFile()`，不要直接创建重复文件 Leaf，也不要让 `App` 代理文件 View 的打开逻辑。
- 新增 Markdown 模式时优先使用插件自定义 state；只有所有 FileView 都共同支持的语义才扩展 `FileViewMode`。
- 需要在 UI 出现前生效的 Vault 配置，必须在 `App.start()` 的配置初始化阶段读取。
- 修改 App 启动顺序时，应验证冷启动、权限失效、Vault 切换、同步后重启和页面关闭刷新状态五条路径。

## 测试建议

功能修改至少覆盖对应模块测试，并执行：

```bash
pnpm build
pnpm test
```

存储与同步改动还应重点覆盖：不同 `cacheKey` 的设备数据隔离、OPFS 重名、目录权限变化、首次同名冲突、本地/远程同时修改、非法远程路径、`.cnote` 优先下载以及 MetadataCache HEAD 发布顺序。

Workspace 或插件改动应优先运行相邻测试，例如 `workspace.test.ts`、`fileTree.test.ts`、`embedExtension.test.ts`、`tableEditor.test.ts`、`recall.test.ts` 和 `plugins.test.ts`。涉及 View state 时同时验证刷新恢复、标签打开去重、嵌入销毁和 JSON 序列化；涉及 Markdown 保存时同时验证 frontmatter 格式化、MetadataCache 快速提交和 `Ctrl/Cmd+S`。

### 编辑草稿与保存冲突

Base 的 metadata 刷新只更新查询结果，保留可视化条件草稿、搜索内容和编辑焦点，独立文件与内嵌代码块均适用。文本文件发生保存冲突时，可通过「处理保存冲突」对照当前编辑和磁盘内容；「保存副本并重新加载」先写入唯一命名的冲突副本，再加载原文件。放弃编辑需勾选确认，且会再次检查磁盘版本，防止覆盖或丢弃对照后发生的新修改。

### Base 大库查询

Base 按 metadata 版本复用文件查询行；metadata 更新会使缓存失效，同一帧内的结果刷新会合并。反链与公式按需读取，搜索输入采用 120ms 防抖，表格和列表每页最多渲染 100 条。分页不改变 YAML 中的 `limit`、排序和汇总语义。

### Base 表达式兼容范围

表达式使用独立语法树解析，支持括号、逻辑运算、比较、加减乘除取余、`note["属性名"]`、数组索引，以及 `date()`、`now()`、`today()`、`list()`、`if()`。`this.file` 指向当前 `.base` 文件或承载代码块的 Markdown 文件（侧栏目前同样使用承载文件，不跟随主区活动文件）。未知文件属性、未知函数、格式错误及公式循环引用会明确报错；缺失笔记属性仍按空值处理，不能误匹配数值范围。尚未实现 Obsidian 全部函数、日期格式化与完整链接对象语义。

### 同步状态与备份

同步设置常驻显示已下载、仅远端、未上传文件修改、未上传 metadata 归档和冲突数量，可展开查看文件路径。同步仍为单向拉取，完成提示明确说明本地修改未上传。状态依据本地待同步记录和最近一次远端目录观察，不代表实时查询远端。

「导出 ZIP」备份 OPFS 中已下载且已保存的文件（包括 `.cnote`），不读取远端正文、不导出 IndexedDB 中的同步凭据。ZIP 内 `vault/` 是可重新打开的本地 Vault，`backup-manifest.json` 记录远端未下载文件和本地待同步状态；它不是远端内容的完整备份。为控制浏览器内存，单次最多 256 MiB、65535 个条目；有未保存内容或冲突时需先处理。导出期间请避免修改文件。

应用新版本缓存就绪后会显示常驻提示，保存后关闭所有应用标签页并重新打开即可更新；不会强制激活新 Service Worker 或覆盖编辑状态。

### Tasks 子弹日记状态

在 Markdown 编辑模式下，右键 CM6 中的任务行，进入「任务状态」子菜单；也可以在任务汇总中右键任务（或聚焦任务后按 Shift+F10）。两个入口均可选择待办 `[ ]`、进行中 `[/]`、完成 `[x]`、取消 `[-]`、延迟 `[>]`、已迁移 `[<]`。修改会写回源 Markdown，保留任务正文、属性与原有换行；完成时沿用 `[completion::日期]`，改为其他状态时移除完成日期。`[<]` 仅表示任务已迁移，不自动移动任务正文。取消和已迁移不计入未完成与逾期，可以通过状态筛选单独查看，筛选方案可持久保存。源笔记未保存、存在冲突，或任务位置/内容变化时会拒绝写回并提示。

CM6 正文的任务菜单由核心 Markdown 编辑器提供，不依赖 Tasks 汇总插件是否启用。右键任务方框或任务文字都可以打开菜单；右键方框不会切换完成状态，左键仍用于勾选。通过语法解析识别任务，代码块与普通段落不会出现任务状态菜单；修改使用编辑器事务，支持撤销并走自动保存。

任务方框区分待办、完成、进行中 `/`、取消 `-`、延迟 `>` 和已迁移 `<`，编辑与预览均显示对应状态。右键方框保持光标位置，方便连续修改。菜单跟踪目标任务行的位置，自动保存更新 frontmatter 或其他行不会误报过期；目标任务内容改变或切换文件后，旧菜单仍会拒绝修改。
