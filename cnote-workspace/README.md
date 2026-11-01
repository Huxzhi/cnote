# cnote-workspace

cnote 的内部工作区插件：多 tab、拖拽分屏、tab 排序、左右栏状态与 `cnoteWorkspace` ViewRegistry 服务。

它不渲染具体文件类型；Markdown、图片、PDF 等由独立 view 插件注册。

## 服务

`cnote` shell 通过 `dsh.client.inject: ["cnote-workspace"]` 加载本插件，然后渲染 `ctx.get('cnoteWorkspace').view`。

其他 view 插件：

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
