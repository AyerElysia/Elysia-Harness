# Session-Communication（已合并进 Daybreak Sentinel）

> 状态：已合并，不再是独立插件，不再单独安装、构建或运行。
>
> 新的职责文档见 [`@elysium/daybreak-sentinel`](daybreak-sentinel.zh.md)。

## 1. 结论

```text
@elysium/session-communication  →  合并到 @elysium/daybreak-sentinel
```

以下能力归 Daybreak Sentinel：

- `session_list`
- `session_read`
- `session_send`
- `session_create`
- turn 增量订阅和来源选择
- 会话群组内的目标校验
- 跨会话创建事件的目标校验

## 2. 不再存在

```text
@elysium/session-communication 独立包
Session-Communication standalone 模式
Session-Communication manage 开关
Session-Communication 独立 turn 订阅存储
```

## 3. 群组语义

Session 工具和 turn 订阅都受 `会话群组` 约束：

- `session_list` 只显示当前会话所在会话群组的成员；
- `session_read` 只读同群组会话的可见历史；
- `session_send` 只能发给同群组成员，不需要逐会话订阅配置；
- `session_create` 创建的新会话默认加入当前群组；也可选择 preset、workspace、title 和宿主支持的模型配置；
- turn 订阅只能选择当前群组内的来源会话；
- 跨群组目标一律拒绝。

完整模型见 [ElyH 会话群组](../architecture/elyh-session-groups.zh.md)。

## 4. 历史职责

合并前 Session-Communication 负责：

```text
session 工具
turn 增量订阅
跨会话定向消息
```

合并后职责没有消失，所有者改为 Daybreak Sentinel，并接受会话群组边界。

## 5. 边界

- 不再有独立 standalone 模式；
- 不再有独立 manager；
- 不创建 DSH 官方 Agent 群组；
- 不跨会话群组读取或发送；
- 不把 `session_send` 变成无边界广播。

## 6. 相关文档

- [Daybreak Sentinel](daybreak-sentinel.zh.md)
- [ElyH 会话群组](../architecture/elyh-session-groups.zh.md)
- [插件文档索引](README.md)