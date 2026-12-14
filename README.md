# Kiro Turn Notifier 0.2.0

在本地 Kiro IDE 1.x 里同时运行多条聊天时，每个事件会带上项目、会话标题和短 ID。通知下方的「打开会话」按钮绑定完整会话 ID。示例文案为 **audio | ✅ 已完成 ·「优化 AEC」 #a3f812**。具体位置、显示时长、折叠和勿扰行为由 IDE 控制。

## 源码与测试

本仓库提供插件源码。通过 Node.js 24 和 npm 在仓库根目录运行以下命令，即可测试并生成本地 VSIX 安装包。

```sh
node --test tests/events.test.cjs tests/io.test.cjs
cd extension
npx --yes @vscode/vsce@4.1.1 package --no-dependencies --allow-missing-repository --skip-license
```

[测试报告与性能数据](TESTING.md)涵盖 59 项自动化测试、安装验证及使用限制。

## 安装与验证

1. 在 Kiro 中打开扩展面板，使用「…」中的 Install from VSIX… 选择安装包。与 0.1.0 的扩展 ID 相同，可直接升级。重载窗口。
2. 在受信任的本地项目中点击状态栏的 Kiro 铃铛，选择「检查监听和跳转命令」。首次使用需先在这个项目开始一次聊天，才能生成会话目录。
3. 让两个聊天分别完成一轮，先点第二条再点第一条，确认打开的标题分别与通知一致。若错过弹窗，打开「最近的会话事件」。若只想重放最后一条，选择「测试通知与跳转」。第一次没有记录时只测试弹窗。
4. 用命令面板搜索 Kiro Turn Notifier 也能访问以上入口。状态栏的数字是当前窗口保留的事件数，包含被静音、被筛选和关闭提醒的事件。

## 提醒与声音

默认弹窗提醒正常完成、未知原因的轮次结束、异常中止、审批、提问。取消和子任务结束仅记录。正常完成表示收到 end_turn，生成结果仍需自行检查。工具批准和问题提醒只负责导航，授权操作由你在 Kiro 内完成。

设置中搜索 **@ext:local-preview.kiro-turn-notifier**。每种事件独立设置 label、level 和 sound。level 可选 popup、sound、both、off。未知结束原因使用 completed 的提醒方式，标签可单独改。以下用户设置示例启用完成和审批提示音，过滤 5 秒以内的正常完成，并允许预览回复末句或待确认问题。

```json
{
  "kiroTurn.completed.level": "both",
  "kiroTurn.approval.level": "both",
  "kiroTurn.question.level": "popup",
  "kiroTurn.showTitle": true,
  "kiroTurn.showDetail": true,
  "kiroTurn.minSeconds": 5,
  "kiroTurn.backgroundOnly": false
}
```

- showDetail 默认关闭。开启后可显示本轮可见回复最后一句、请求文字或停止原因，最多 125 个字符。共享屏幕时可关闭 showTitle 和 showDetail。修改设置不会清除已经弹出的通知。
- minSeconds 只过滤耗时已知的正常完成及未知结束。backgroundOnly 在当前窗口处于前台时静音并隐藏所有弹窗。可从铃铛临时暂停或恢复本窗口全部提醒。
- 声音默认关闭。开启或试听时，Windows 调用系统 PowerShell 播放预设 SystemSounds，macOS 使用 afplay，Linux 使用 paplay 和 freedesktop 音效。声音合并间隔为 800 毫秒。企业策略禁止 PowerShell 或系统缺少播放器时请保留 popup。排查请看输出面板 Kiro Turn Notifier。

## 工作机制和限制

- 只读本机 ~/.kiro/sessions 下按工作区路径哈希匹配的 messages.jsonl 和 session.json。按新增字节处理 turn_end、pending_interaction、interaction_resolved 和 sub_agent_complete 等事件。自动忽略恢复标记。使用 kiroAgent.viewSession 和备用 kiroAgent.sessions.switch 跳转。
- 默认不启动外部进程，无联网逻辑、无 Hook、无运行时第三方依赖，不改项目和 Kiro 配置。日志只输出时间、事件类型、计数、提醒方式、调用结果和错误码。通知可能留在 IDE 通知中心。插件的最近 50 条记录只在窗口内存中保留，重载或更换项目后清空。
- 监听最近活跃的 96 个会话目录，另有 5 秒全量核对。启动和日志替换只检查末尾 4 KiB，分块读取常规增量。单行超过 2 MiB 时跳过这一行。历史文件整体重写、缺时间戳的旧记录导入、同一项目开多窗口可能造成遗漏或重复。未捕获开始时间时不按时长过滤。
- 支持本地 Kiro IDE 1.x，未支持 CLI、旧存储、Remote SSH、WSL 远程窗口或容器。使用内部命令及存储格式，升级后可能变化。命令若静默返回，插件无法判断聊天是否真正切换。安装包未经签名，未发布市场。当前仅验证 Linux 版安装和模拟事件，未完成登录后的 GUI 和跨平台实机测试。

## 参考

交互参考 [Claude Notifier](https://github.com/ashmitb95/claude-notifier)，存储与跳转参考 [Kiro Chat Search](https://github.com/meicuode/KiroChatSearcher) 和 [Kiro Pet](https://github.com/talhakhalil0703/Kiro-Pet)。本扩展为独立实现。
