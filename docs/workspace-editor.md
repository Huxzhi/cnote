# 工作区与 Markdown 编辑器

[返回架构与功能开发指南](architecture.md)

## Workspace 与 View

Workspace 的数据模型位于 `src/workspace/model.ts`，以 `SplitNode -> TabsNode -> LeafNode` 表示布局。`Workspace` 负责改变模型和分发事件，`mountWorkspace()` 负责 DOM 渲染与交互，`WorkspaceLeaf` 是 View 可使用的受限运行时桥。

### 布局、Leaf 与文件打开

Workspace 划分为 `left/main/right` 三个 region。每个 region 保存自己的 Split/Tabs/Leaf 树、宽度和折叠状态；侧栏拖到折叠阈值以下会直接隐藏。状态栏属于整个 Workspace 壳层并固定在应用窗口右下角，可显示布局“正在保存／已保存”状态。布局渲染器根据 `LayoutChange.parts` 只更新受影响的 region、Ribbon 或状态栏，插件 View 内部的局部状态变化不应要求 Workspace 重建整个 Leaf。

打开文件统一调用 `Workspace.openFile(path, target?)`：

- 先从扩展名注册表选择 View type；
- 如果任意 Leaf 已经打开同一路径，直接激活该 Leaf，不创建重复标签；
- 普通点击只在当前可见的页面中查找同一 View type、未固定且已保存的可导航 Leaf，包含所有分屏及展开侧栏中各标签组当前展示的页面；优先当前活动页，其次最近获得焦点的可见同类型页。后台标签及折叠侧栏中的页面不参与替换。文件树、搜索等工具页获得焦点不影响查找其他可见文件页。没有符合条件的页面时复用可见空白页或新建标签；不同类型、未保存、正在保存或有保存冲突的页面不会被自动替换。也可以显式要求新标签、右侧分屏或指定 `WorkspaceLeaf`；
- 文件重命名和删除由 FileManager 监听 Vault 事件，分别迁移 state 中的路径或关闭对应 Leaf。

同类型文件切换保留 View 实例和前进/后退历史。Markdown 保留 CM6 EditorView，仅安装新文件的 EditorState，重置撤销历史、选区和滚动位置；加载正文不会触发自动保存，也不会把上一份文件的撤销内容带入下一份文件。

创建/关闭 Leaf、切换活动标签、固定、分屏、拖动和侧栏尺寸变化都会立即更新内存布局，并经 `VaultConfigStore` 的 300ms 防抖保存到 `.cnote/workspace.json`。`Workspace.save()` 会先从所有已实例化 View 抓取最新 state，再立即 flush；App 在 `pagehide` 和 `close()` 时调用它。文件内容保存不走这条布局通道。

新增内容展示通常应当：

1. 实现 `View`、`ItemView` 或 `FileView` 子类；需要保存的文本格式优先继承 `TextFileView`。
2. 在插件 `onload()` 中使用 `registerView()` 注册 View factory。
3. 文件类型还需通过 `registerFileViewType()` 建立扩展名到 View type 的映射。
4. 通过 `Workspace.openFile()`（文件视图）、`Workspace.openView()`（单例功能面板）或 `Workspace.ensureSidebarLeaf()`（左右侧栏常驻辅助面板）打开，不直接修改布局 DOM。
5. 在 View 卸载时释放编辑器实例、事件监听和其他资源。

Workspace 的持久状态只保存可序列化布局和 View state；临时 DOM、编辑器实例、导航栈等运行时对象不能写入配置。

Tab 栏按标签 ID 复用 DOM，切换页面只更新选中状态，保留横向滚动位置和键盘焦点；新增、关闭、排序及标题变化按需更新，不再整体替换标签栏。

已打开的视图页面在切换 tab 时保持 DOM 挂载，仅隐藏非当前页面，不重新插入编辑器或 PDF iframe。每个分屏独立切换可见页面，隐藏页禁止焦点交互；已实例化的视图默认常驻，关闭标签、注销视图或工作区切换/销毁时释放资源。代价是同时打开大量文件会占用更多内存。

拖拽工作区时，只有从 tab 栏拖出的标签页会触发内容区分屏或移动标签。文件树拖到 CM6 由编辑器插入 WikiLink，不会触发分屏；拖到 tab 栏仍可打开文件。

### FileView 状态与嵌入

文件视图的继承层次是 `View -> ItemView -> FileView -> EditableFileView -> TextFileView`。`.base` 和 `.canvas` 都是 Vault 中的文本文件，因此各自由独立核心插件注册，并使用 `TextFileView` 统一处理读取、dirty 状态、延迟保存、关闭前保存和错误提示。Base 文件只保存 YAML 查询与视图配置；当前选择的 Base 视图和源码面板开关保存在 leaf state。Canvas 文件只保存 JSON Canvas 的 nodes/edges；平移、缩放和选择状态属于 Workspace，不写回 `.canvas`。

文件类型仍通过普通的 `registerView()` 注册唯一 factory，`registerFileViewType()` 只建立扩展名到 View type 的映射。Workspace 不保存“编辑 factory”和“预览 factory”，也不负责生成文件页面里的 DOM；插件创建的同一个 View 实例根据 state 自己选择渲染方式。

所有 `FileView` state 都显式包含 `mode` 与 `embedded`。只读 `FileView` 始终归一化为 `{ mode: 'view' }`，但既可以作为普通标签页，也可以用 `{ embedded: true }` 嵌入其他页面。`EditableFileView` 默认 `{ mode: 'edit', embedded: false }`，并支持在 `'edit'` 与 `'view'` 间切换。标签页右键“预览模式”只更新当前 Leaf state 并调用同一实例的 `setState()`；进入预览前先保存，路径、Viewport 和插件自定义 state 均继续保留。

Markdown `![[path]]` 根据扩展名找到已注册 factory，创建一个不进入布局树的临时 View，并传入 `{ path, mode: 'view', embedded: true }`；嵌入销毁时同时释放该 View。Markdown 的标题或块引用仍由只读 CM6 截取指定片段，路径没有扩展名时只补全为 `.md` 后解析。Markdown、Base、Canvas 与 Excalidraw 都在各自插件内部响应模式变化；PDF、图片等不可编辑类型只需实现 `FileView`。

### Markdown 编辑器

Markdown 使用同一个 `MarkdownView` 承担编辑和预览，由 state 的 `mode` 决定创建可编辑 CM6 还是只读 CM6。主要扩展包括：

- frontmatter 解析、隐藏和保存前格式化；
- 标题、列表/任务、wiki link、标签、代码语言和 Markdown 快捷输入；任务内联字段默认提供 `area`、`project`、`due`、`completion`、`priority`，并从 MetadataCache 的属性倒排表补全已经使用过的自定义 key 和 value；
- 围栏代码块通过 `src/lib/cm6/codeLanguages.ts` 接入 `@codemirror/language-data`（支持 C、C++、C#、Java、Python、JavaScript/TypeScript、Go、Rust、SQL、HTML、CSS、JSON、YAML、Shell 等常用语言及 `py`/`rs`/`kt`/`golang`/`cc`/`md`/`docker` 等常见别名和 `python{1-3}`、`java:Main.java` 等附加标注），首次遇到某语言时按需加载解析器；`darkHighlightStyle` 将代码 token 映射到 7 套内置主题均提供的 `--code-*` CSS 变量，编辑、只读预览、嵌入、Callout 和反链上下文预览共用同一套高亮规则并随主题实时切换；未知或 `text`/`plaintext`/`base` 标识回退为普通代码；
- `[[...]]` 补全、链接解析和 Vault 文件拖入编辑器；
- `![[...]]` Markdown 标题/块嵌入、图片嵌入，以及 Base、Canvas、Excalidraw 等已注册 FileView 的只读嵌入；
- 可视化 Markdown 表格编辑，支持单元格输入、行列增加/删除/排序和仅在表格组件内部生效的 Pointer Events 行列拖动；左上角按钮可临时切回原始文本；
- 编辑器右键菜单的插入、格式和剪贴板分区，以及插件命令扩展点；
- 正文底部按文件折叠地展示正向链接、反向链接和相同标签页面；相同标签按标签分组，正文 `#tag` 像双链一样展示所在行上下文，只有 frontmatter `tags` 而没有正文引用时只显示文章条目，没有内容的分区自动隐藏。

文件标题只在 Markdown View 中显示，省略 `.md` 后缀并可原地重命名；实际操作调用 `app.fileManager.renameEntry()`。面包屑和文件名点击通过 File Explorer 插件公开的 `revealPath()` 定位文件树，不通过全局广播猜测 UI 状态。导航栏同时显示“已修改”或正在保存图标。

### 编辑工具栏

可选插件 `editing-toolbar` 在可编辑的主 CM6 实例上安装 `ViewPlugin`。预览、Recall、嵌入、Callout 和反链上下文均不显示工具栏。每个实例只移除自己的 DOM，并在销毁时关闭菜单、断开尺寸观察和事件监听。同一标签导航到其他文件时，`EditorView.setState()` 用新状态重建工具栏和撤销、重做状态。

- 顶部模式将工具栏放在文件导航区下方、`.markdown-view__scroll` 之前，正文独立滚动。窄窗默认按实测宽度把尾部按钮收进「更多操作」菜单，也可设置为自动换行。
- 浮动模式随非空选区移动，定位限制在当前窗格和视口内。选区收起、焦点移出编辑器与工具栏或按 Esc 时隐藏。下拉菜单复用 `Menu`，打开时沿用编辑器的自动保存暂缓规则。
- 格式切换复用 Markdown 语法树、颜色前缀、`linePrefixChange` 与 `wrapCallout`。清除格式会移除选中的行内标记，保留链接文本或双链别名。无选区时移除当前行的块前缀和光标所在的行内格式。即使关闭「双等号高亮」的显示，工具栏也可显式插入高亮源码。
- 点击按钮保留正文选区。键盘聚焦工具栏后可用左右方向键移动，Esc 返回正文。多选区格式修改合并为一次事务，可一次撤销。

### 输入、列表与粘贴

设置 → 编辑 → 段落 Tab 缩进默认使用 4 个空格，可改为 2 个空格或关闭，配置按 Vault 保存并立即作用于已打开的编辑器。普通段落的 Tab 在光标处插入空格，选中多行时整体增加行首缩进；Shift+Tab 删除最多一级行首空格或一个制表符。关闭后普通段落恢复 Tab 焦点导航；列表沿用原有缩进、反向缩进与空列表回车规则。写入的是真实空格，因此符合 Markdown 规则时，行首四空格可能形成缩进代码块。

设置 → 编辑 → 连续中文符号替换为英文默认开启：连续输入两个相同中文符号，原地替换为一个对应的英文符号，例如 `，，` → `,`、`。。` → `.`、`““` / `””` → `"`、`＄＄` / `￥￥` → `$`。中文方括号作为双链快捷输入例外：`【【` → `[[`、`】】` → `]]`。支持中文逗号、句号、顿号（转 `/`）、分号、冒号、问号、感叹号、单双引号、方括号、书名号，以及全角 ASCII 标点（括号、美元、井号、百分号、星号、加减号、等号、斜杠、反斜杠、竖线、波浪号等）；`——` → `-`，`……` → `.`。只处理连续相同符号，不将 `“”` 等不同符号组合替换。输入法确认后再替换；输入法自动补全成对括号时，等待光标定位后替换，例如 `【【|】】` → `[[|]]`（`|` 表示光标），保留中间的输入位置。不改写粘贴内容、单个符号或已有文本；关闭后立即停止，配置随 Vault 保存并沿用旧双括号开关的值。

CM6 列表中按 Enter 会延续当前列表层级和缩进：无序列表继续使用原标记，有序列表继续编号，标准任务列表继续生成待办项。空列表项遵循 Markdown 默认的退级/退出行为；`- -`、`- =` 等自定义前缀仍优先使用原有续行规则。

空列表项按 Enter 时先向前退一级缩进，保留列表标记；已到顶层时再取消列表格式，不插入额外空行。普通列表、任务列表和自定义前缀均遵循此规则；有正文时仍延续同级列表，自动折行的显示缩进不受影响。

列表内容超过编辑器宽度时，自动折行采用悬挂缩进，续行对齐列表正文；编辑和只读预览均支持无序、有序、任务列表及自定义前缀，缩进仅影响显示，不修改 Markdown 内容。

设置 → 编辑 → 粘贴链接自动获取网站标题默认开启（按 Vault 保存）。在 CM6 正文粘贴单个 HTTP/HTTPS 网址时，异步访问网页并尝试提取标题，成功后转换为 `[网页标题](<网址>)`；键盘粘贴和编辑器右键粘贴均支持。代码、数学公式、Frontmatter 和已有链接内不转换。获取期间修改或撤销该网址会取消替换，其他位置的编辑会映射位置，保留光标；关闭视图会取消请求。最多读取 256 KiB，8 秒超时，跨域限制、离线、无标题或请求失败均保留原网址，不使用第三方代理。

Markdown 的 CM6 网页链接扩展会识别 `http://`、`https://`、`www.` 裸网址，以及 `<网址>` 和 `[文字](网址)`，添加链接样式并支持单击在新标签页打开。编辑器、只读预览和反链上下文预览共用此扩展；代码块、行内代码、frontmatter、图片和 Wiki 内部链接不参与网页跳转。仅允许 HTTP/HTTPS 协议，跳转不会改变笔记内容。

### 高亮、提示块与公式

CM6 支持 `==文字==` 默认黄色高亮，并兼容 Obsidian 彩色高亮：在开头的 `==` 后紧接颜色球，使用 `==🔴红色==`、`==🟠橙色==`、`==🟡黄色==`、`==🟢绿色==`、`==🔵蓝色==`、`==🟣紫色==`。预览隐藏颜色球与等号，光标进入高亮时显示原始标记供编辑；预览复制只复制显示的正文。颜色球出现在其他位置或不属于上述六色时作为普通文字保留。可与加粗、链接等行内格式组合，代码和公式中的等号保持原样。设置 → 编辑 → 双等号高亮默认开启，按 Vault 保存，修改后已打开的编辑、预览和嵌入立即更新；关闭时显示原始标记，不修改文件。可通过 `--markdown-highlight-background` 调整默认背景，或通过 `--markdown-highlight-{red|orange|yellow|green|blue|purple}-background` 分别调整六色背景；Callout、嵌入及预览复制复用相同规则。

彩色加粗：`**🔴红色**`、`**🟠橙色**`、`**🟡黄色**`、`**🟢绿色**`、`**🔵蓝色**`、`**🟣紫色**` 使用对应的字体颜色并保留粗体，`__🔴文字__` 同样支持。颜色球须紧跟起始加粗标记；普通加粗保持原样。预览隐藏颜色球，编辑时显示原始标记，预览复制仅保留正文；代码、公式和 Frontmatter 不应用此装饰。该功能独立于双等号背景高亮开关，编辑、Callout 与嵌入复用相同规则。可通过 `--markdown-strong-{red|orange|yellow|green|blue|purple}-color` 调整颜色，内置浅色与深色默认值。这是 Cnote 的加粗扩展语法，不声明为 Obsidian 原生语法。

颜色自动补全：在 CM6 编辑视图输入 `==` 弹出六种背景高亮颜色，输入 `**` 弹出六种加粗字体颜色。使用上下方向键选择、Enter 确认，或点击候选；选定后插入颜色球，补齐缺少的结束标记并将光标停在正文位置（如 `==🔴|==`、`**🔵|**`，`|` 表示光标），已有结束标记不会重复插入。不选颜色时可直接继续输入正文，或按 Esc 关闭菜单，保持普通高亮/加粗。代码、公式、Frontmatter 和已完成的结束标记后不触发。关闭“双等号高亮”时停止 `==` 的颜色建议，`**` 字体颜色建议仍可用。

支持 Obsidian Callout：`> [!note] 标题`，后续引用行作为正文；支持标准类型及别名（未知类型使用 note 样式）、`[!tip]+` 默认展开、`[!warning]-` 默认折叠和嵌套提示块。标题及正文复用只读 Markdown 预览，可包含双链、列表和公式。光标进入提示块时显示源码；默认编辑视图中点击正文或不可折叠的标题即可直接编辑，并尽量定位到点击位置，无需编辑按钮。可折叠 Callout 使用简洁的无边框箭头，点击整个标题行即可展开/收起，也支持 Tab 聚焦后按 Enter 或空格操作；标题中的链接保留跳转行为，只读预览也支持折叠。折叠状态只影响当前显示。CM6 右键“更改格式 → Callout 提示块”可将选中文字包装为提示块，未选中时插入默认模板。

Callout 块不使用外边距，标题与正文的间距放在块内，避免影响 CM6 的块高度测量和滚动定位。

CM6 支持 `$E=mc^2$` 行内公式及独占一行的 `$$…$$` / 多行 `$$` 块级公式，使用本地打包的 KaTeX（含字体，无需 CDN）。编辑时光标进入公式范围显示源码，离开后渲染；可点击公式编辑，只读预览始终渲染。代码中的美元符号和转义的 `\$` 不作为公式处理，未闭合公式保留源码，语法错误显示错误提示而不中断编辑。“复制预览文本”将公式复制为一份 TeX 表达式，避免 KaTeX 双重 DOM 产生重复内容。

CM6 选中文字后右键可选“复制预览文本”：将完整文档快照放入临时只读 CM6 实例，复用页面的预览扩展，从实际渲染的选区提取文字，再销毁临时实例。不再使用单独的 Markdown 去标记转换器。标题、链接、BuJo 自定义前缀等按页面预览规则显示，保留正文和空行；代码符号保持原样，表格按制表符与换行输出，不复制预览操作按钮。长文会遍历渲染区域，避免只复制屏幕内的内容；复制不改变原文或选区。只读预览的普通复制/快捷键复制也使用该流程；编辑模式的普通“复制”仍复制原始 Markdown。输出为预览文字，不包含颜色样式或图片/PDF 的图像内容。行首为 `- - `、`- = `、`- ~ ` 等组合前缀时，按 Enter 自动延续前缀与缩进；空前缀行再次 Enter 退出，代码块和表格内不启用该规则。

### 属性表与自动保存

Frontmatter 属性表根据当前编辑面板宽度自适应：宽面板保持键值两列，窄面板改为上下排列，输入框不会撑出卡片；长值仍可在输入框内移动光标查看和编辑。

顶部 frontmatter 属性表的字段名和值支持浏览器原生补全，候选实时读取 MetadataCache 已有字段及对应字段的值。字段名排除当前表中已使用的其他字段；数组值按逗号续填并保留已有项。聚焦或输入时更新候选，最多显示 100 项，仍允许输入任意新值，失焦后写回笔记。

Markdown 自动保存采用 5 秒空闲防抖，继续输入会重新计时。中文输入法组合输入、当前视图属性输入框、设置等弹窗及右键菜单操作期间暂缓自动保存，结束后重新等待空闲间隔；待保存内容仍显示未保存状态。手动保存及关闭文件前的保存保持原有流程。该调度不取消已开始的写入，保存期间的新修改会安排下一轮保存；光标和正文仍通过增量更新保持稳定。

Markdown 自动保存仅提交 Frontmatter 实际变化的文字，日期未变化时不重复更新编辑器。首次补充 Frontmatter 后光标仍留在原正文位置；已有属性表在字段结构不变时复用 DOM，避免保存时闪动，自动日期更新不单独进入撤销历史。

“设置 → 编辑 → 自动日期忽略文件夹”可独立配置不自动维护日期的目录，每个条目填写一个相对 Vault 根目录的路径（如 `Templates`、`资源/模板`），输入时自动补全 Vault 中的文件夹，可点击“＋”增加条目或单独删除，包含子目录，区分大小写，不支持通配符。配置保存在 `.cnote/settings.json`，修改后立即生效；留空恢复所有目录的日期维护。被忽略的 Markdown 保存时不会自动添加或更新 `created`、`updated`、`dated`，已有字段和模板占位符保持原样；文件仍正常显示、索引和同步，不与模板插件目录联动。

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

### Workspace 主题配置

「设置 → 外观 → 本机字体」使用设备设置中的 `interfaceFont` 和 `textFont`。只有点击「读取本机字体」才调用 `window.queryLocalFonts()`，按 `family` 去重后的候选列表仅保留在本次设置窗口。启动和偏好变更时，`applyDeviceFonts` 将单个字体名作为 CSS 字符串写入 `--font-interface` 和 `--font-text`，并保留默认字体作为后备。清空字段会移除对应覆盖。Markdown 编辑、只读预览和嵌入共享正文字体，围栏代码块沿用等宽字体。这些设置不写入 Vault 或主题包。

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

CM6 主编辑区默认保留底部留白及最小可点击高度。点击正文下方空白处可聚焦并将光标放到文末，不会插入额外空行。主题可通过 `--editor-padding-top`、`--editor-padding-inline`、`--editor-padding-bottom`、`--editor-min-height` 调整；只读预览和嵌入编辑器不增加这段留白。

CM6 聚焦时不显示外框高亮，保留正常光标和文字选中效果；其他控件保留键盘焦点提示。

项目图标采用液态玻璃风格：暖灰香槟色渐变圆角底、半透明折角笔记、边缘高光和带连接点的白色字母 C。矢量源文件为 `public/favicon.svg`，同时提供 32px 浏览器图标、180px Apple Touch 图标，以及 `public/manifest.webmanifest` 所引用的 192px、512px 与 maskable 512px PWA 图标；切换内置主题时会同步更新 `<meta name="theme-color">` 以匹配独立窗口标题栏底色。
