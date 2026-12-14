<img src="extension/icon.png" width="80" height="80" alt="Kiro Turn Notifier">

# Kiro Turn Notifier

在 Kiro IDE 或 VS Code 里接收 Kiro 的完成、审批、提问和异常提醒。点击 **打开会话** 返回对应聊天，错过弹窗时，点状态栏的铃铛，选择 **最近的会话事件** 查看本窗口最近 50 条记录。

## 安装

1. 如果曾手动安装 `local-preview.kiro-turn-notifier`，先禁用或卸载旧版，避免重复通知。已经配置的项目 Hook 可以保留。
2. 在本机扩展面板搜索 `@id:YuanhaoLiu.kiro-turn-notifier`，选择 **Kiro Turn Notifier** 并安装。使用 SSH 时也安装在本机。
3. 重载窗口，打开受信任的项目。从这个项目开始新一轮对话。默认使用文件监听和每 5 秒一次的轮询，启动前的历史消息不会补发。

在 [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=YuanhaoLiu.kiro-turn-notifier) 或 [Open VSX](https://open-vsx.org/extension/YuanhaoLiu/kiro-turn-notifier) 查看扩展。离线安装请[下载 VSIX](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/YuanhaoLiu.kiro-turn-notifier-1.0.0.vsix)，在扩展面板选择 **… → Install from VSIX…**。

Windows、macOS、Linux（含 Ubuntu）使用同一个安装包。通知和状态栏跟随编辑器的亮色、暗色或高对比度主题。

## 选择会话

| 使用场景 | 操作 |
| --- | --- |
| Kiro IDE 1.x | 直接聊天，点 **打开会话**。 |
| 原生 VS Code | 要在编辑器内打开聊天，另装官方 [Kiro for VS Code](https://open-vsx.org/extension/kiro/kiro-for-vscode)，用它打开项目并登录。仅使用 CLI 时可以跳过。 |
| Kiro CLI v3 | 从编辑器打开的同一项目根目录运行 `kiro-cli`。在受支持的会话 ID 下点 **用 CLI 恢复**，会在新终端运行 `kiro-cli chat --resume-id <ID>`。项目所在机器需要能直接运行 `kiro-cli`。 |
| 本机 Kiro Crew | 启动 Gateway，在一个窗口的铃铛菜单中选 **开启本机 Crew 提醒**。Dashboard 聊天有新回复时点 **打开 Crew**，在浏览器返回该聊天。关闭窗口后需重新开启。 |

Crew 会监听本机所有 Dashboard 聊天。自定义目录用 `kiroTurn.crewHome` 指向包含 `sessions` 的目录，端口用 `kiroTurn.crewPort`，默认 5476。回复提醒不能判断后台任务是否全部完成。尚未覆盖远程 Crew、云会话、CLI v2 历史格式、WSL 和开发容器。

## 开启第三种监听方式

1. 在项目所在机器确认 `node --version` 可用，建议 Node.js 18 或更新版。SSH 项目请在远端确认。
2. 点铃铛 → **配置项目 Stop Hook → 安装 Stop Hook**。多根项目请选择实际发起会话的目录。
3. 在 Kiro 中检查 Hook 内容，按需信任并新开会话。完成一轮后，在 **检查监听和跳转命令** 中查看 Hook 信号数。
4. 如需停用，在同一菜单中选 **移除 Stop Hook**。卸载插件前也可先移除 Hook。

安装会在项目中创建 `.kiro/hooks/kiro-turn-notifier.json`、`.kiro/turn-notifier/stop.cjs` 和忽略信号的 Git 规则。已有同名文件内容不同时会停止。若只想在自己电脑使用，请勿把这些文件提交到项目仓库。

Hook 仅在收到会话 ID 时写入空标记文件，文件名包含会话 ID、时间、随机值和可选的轮次摘要，保留最近 128 个。移除后可手动清理 `.kiro/turn-notifier/signals`。Hook 和日志同时到达时优先使用日志。只有 Hook 时显示 **本轮结束**，无法判断运行时长或是否成功。

## 使用 Remote SSH

打开 SSH 远程项目，确认状态栏提示的主机和会话数量。通知及声音在本机出现，插件使用编辑器已有连接。

- 项目在 `/home/用户名`、`/root` 或 `/Users/用户名` 下时，先使用自动识别的主目录。
- 项目在其他路径，或识别的用户不对时，在远端终端执行 `echo "$HOME/.kiro/sessions"`。点铃铛 → **设置远程会话目录**，粘贴输出的绝对路径。路径按 SSH 主机保存，留空恢复自动识别。
- 远端日志有变化时，编辑器会把文件读到本地内存。超过 `kiroTurn.remoteMaxMiB`（默认 8 MiB）后只检查会话状态，可能漏掉短轮次。建议配合 Stop Hook 使用。短时断线请保持窗口开启，恢复连接后会重试。

## 设置提醒

在设置中搜索 `@ext:YuanhaoLiu.kiro-turn-notifier`。各类提醒可以选择 `popup`（默认弹窗）、`sound`（声音）、`both`（两者）或 `off`（只保留记录）。取消和子任务默认不弹窗。

需要完成时响铃、仅在后台提醒且过滤已知耗时不足 5 秒的完成事件时，将下列配置合并到用户设置。

```json
{
  "kiroTurn.completed.level": "both",
  "kiroTurn.backgroundOnly": true,
  "kiroTurn.minSeconds": 5
}
```

- 共享屏幕时，将 `kiroTurn.showTitle` 和 `kiroTurn.showDetail` 都设为 `false`。正文预览默认关闭。
- Linux 提示音需要本机可用的 `paplay` 或 `pw-play` 和系统音效文件。可通过铃铛菜单试听。
- 收不到提醒时，检查编辑器勿扰模式和本窗口暂停状态。按 `Ctrl+Shift+P`（macOS 用 `⌘⇧P`），运行 **Kiro Turn Notifier: 检查监听状态**。仅有 CLI 时，编辑器内跳转命令可能显示未注册。
