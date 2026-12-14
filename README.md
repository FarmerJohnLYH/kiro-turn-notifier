<img src="extension/icon.png" width="80" height="80" alt="Kiro Turn Notifier">

# Kiro Turn Notifier

Kiro 完成一轮对话、需要你批准操作或回答问题时，点击 IDE 通知里的 **打开会话**，就能回到发出提醒的聊天。

## 安装

1. [下载 kiro-turn-notifier-0.2.1.vsix](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/kiro-turn-notifier-0.2.1.vsix)。
2. 在 Kiro 中打开扩展面板，点击右上角 **… → Install from VSIX…**，选择下载的文件。
3. 重载 Kiro 窗口，打开受信任的本地项目，开始聊天。默认开启弹窗，无需配置 Hook。

适用于 Kiro IDE 1.x 的本地聊天。暂不支持 Kiro CLI、Remote SSH、WSL 远程窗口和开发容器。

## 查看提醒

同时运行多个会话时，按通知里的项目名、会话标题和短 ID 区分聊天。下方是一条完成提醒。

> **audio | ✅ 已完成 ·「优化 AEC」 #a3f812**
> **打开会话**

点击状态栏的 **Kiro 铃铛**，可以执行以下操作。

- **最近的会话事件**　找回错过的提醒，选择一条即可跳转。当前窗口最多保留 50 条，重载或切换项目后清空。
- **暂停本窗口提醒**　临时关闭弹窗和声音，再点一次即可恢复。暂停期间仍可查看事件记录。
- **测试通知与跳转**　重放最近一条提醒。还没有记录时，只测试弹窗。

## 自定义提醒

在 Kiro 设置中搜索 `@ext:local-preview.kiro-turn-notifier`，分别设置完成、审批、提问、异常、取消和子任务结束时的提醒方式。

| 选项 | 效果 |
| --- | --- |
| `popup` | 只弹窗 |
| `sound` | 只播放提示音 |
| `both` | 弹窗并播放提示音 |
| `off` | 只保留事件记录 |

默认仅在完成、审批、提问和异常时弹窗。要让审批和提问同时响铃，并过滤耗时不足 5 秒的正常完成提醒，可将以下配置合并到用户设置 `settings.json` 中。

```json
{
  "kiroTurn.approval.level": "both",
  "kiroTurn.question.level": "both",
  "kiroTurn.minSeconds": 5
}
```

- 只想在 Kiro 窗口处于后台时收到提醒，将 `kiroTurn.backgroundOnly` 设为 `true`。
- 想在通知里预览回复末句或问题内容，将 `kiroTurn.showDetail` 设为 `true`。
- 共享屏幕时，可将 `kiroTurn.showTitle` 和 `kiroTurn.showDetail` 都设为 `false`，隐藏会话标题和正文。

## 没收到提醒怎么办？

先检查 IDE 勿扰模式和本窗口的暂停状态。再打开命令面板（Windows / Linux 按 `Ctrl+Shift+P`，macOS 按 `⌘⇧P`），运行 **Kiro Turn Notifier: 检查监听状态**，查看会话数量和跳转命令。若会话数为零，先在当前项目发起一次聊天，再重新检查。
