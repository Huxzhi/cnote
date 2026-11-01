# cnote-image

cnote 的图片查看器 view。

- 匹配 `png/jpg/jpeg/gif/webp/bmp/ico/avif/svg`
- 通过 `cnote-index` 的 `/api/vault-index/asset?path=...` 读取原始字节
- 使用 `<img>` 渲染，支持最大尺寸适配和“Open”新标签页打开

依赖：

```json
{ "dsh": { "client": { "inject": ["cnote-workspace"] } } }
```

```sh
pnpm install
pnpm build
```
