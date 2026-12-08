---
type: dashboard
status: published
tags: [demo/base]
aliases: [项目仪表板]
---
# 项目仪表板

同一批项目笔记可以直接嵌入当前页面。下表只展示 `active` 项目：

```base
filters:
  and:
    - 'type == "project"'
views:
  - type: table
    name: 正在推进
    filters:
      and:
        - 'status == "active"'
    order:
      - file.name
      - status
      - priority
      - file.tags
```

打开 [[Projects.base]] 可以查看全部三个项目和更多视图。将 [[Knowledge-Workbench]] 的 status 改为 completed 后，它会离开这个表格。

GitHub 会把上方代码显示为配置文本；请在 Cnote 中查看实际动态表格。
