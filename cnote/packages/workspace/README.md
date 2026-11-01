# cnote-workspace

cnote 的工作区插件：**文件树**、多 tab、拖拽分屏、tab 排序、左右栏状态与 `cnoteWorkspace` ViewRegistry 服务。

它不读取磁盘；文件树数据来自 `ctx.get('cnote')`（由 cnote shell 提供），文件内容由 view 插件渲染。

## 服务

`cnote` shell 通过 `ctx.inject(['cnoteWorkspace'])` 拿到服务，渲染：

- `ctx.get('cnoteWorkspace').tree`：文件树组件，数据来自 `ctx.cnote`
- `ctx.get('cnoteWorkspace').view`：tab/分屏区域

view 插件：

```json
{ "dsh": { "client": { "inject": ["cnote-workspace"] } } }
```

```ts
const workspace = ctx.get('cnoteWorkspace')
const dispose = workspace.registerView({
  id: 'my.view',
  title: 'My view',
  match(file) { return file.path.endsWith('.foo') ? 100 : 0 },
  component(props) { return <View {...props} /> },
})
ctx.effect(() => dispose, 'my.view')
```

View 通过 `actions.setContent` / `actions.save` 修改文件；workspace 负责 tab 生命周期、版本守卫保存和布局持久化。

## 构建

```sh
pnpm install
pnpm build
```
