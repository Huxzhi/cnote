# cnote

一个 DSH bundle，内部包含：

- `packages/host`：**必需**，扫描/索引/metadata/读写/资源路由，配置页
- `packages/shell`：Client 壳层与 `cnote` 数据源
- `packages/workspace`：可选工作区（文件树、多 tab、拖拽分屏、ViewRegistry）
- `packages/cm6`：可选 Markdown 编辑/预览
- `packages/image`：可选图片查看器
- `packages/pdf`：可选 PDF 查看器

安装本 bundle 后，Plugins 里只需管理 `cnote` bundle；内部行可以单独启用/禁用。Host 行是必需的。

## 开发

```sh
cd cnote
dsh plugin --profile <profile> add .
```

每个子包仍有自己的 `package.json`、`client.js` 和构建脚本。
