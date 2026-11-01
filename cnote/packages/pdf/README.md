# cnote-pdf

cnote 的 PDF 查看器 view。

- 匹配 `.pdf` 或 `application/pdf`
- 通过 `cnote-index` 的 `/api/vault-index/asset?path=...` 读取原始字节
- 使用 Chromium 内置 PDF viewer 的 `<iframe>` 渲染，并提供“Open in tab”兜底

依赖：

```json
{ "dsh": { "client": { "inject": ["cnote-workspace"] } } }
```

```sh
pnpm install
pnpm build
```
