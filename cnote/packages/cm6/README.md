# cnote-cm6

cnote 的 Markdown 视图插件，复用 cnote 仓库的 CodeMirror 6 扩展，注册两个 view：

- `cnote.markdown`：可编辑 CM6，live preview，`Mod-s` 保存
- `cnote.preview`：只读 CM6 渲染预览

```json
{ "dsh": { "client": { "inject": ["cnote-workspace"] } } }
```

通过 `ctx.get('cnoteWorkspace').registerView(...)` 注册；文件内容由 workspace 管理，保存通过 `actions.save()`。

## 构建

```sh
pnpm install
pnpm build
```

`pnpm build` 使用 esbuild 打包 cnote 的 CM6 扩展、CodeMirror、KaTeX、Lucide 和字体 CSS。React 保持 external。
