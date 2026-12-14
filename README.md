<img src="extension/icon.png" width="80" height="80" alt="Kiro Turn Notifier">

# Kiro Turn Notifier

Kiro 完成一轮对话时，点通知里的 **打开会话** 返回原聊天。需要批准或回答时，点 **查看请求** 或 **去回答**。打开请求不会自动批准操作。

## 安装

1. 在 [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=YuanhaoLiu.kiro-turn-notifier) 或 [Open VSX](https://open-vsx.org/extension/YuanhaoLiu/kiro-turn-notifier) 搜索并安装 `YuanhaoLiu.kiro-turn-notifier`。SSH 窗口也安装在本机。
2. 如果安装过 `local-preview.kiro-turn-notifier`，先停用旧版，防止重复通知。
3. 重载窗口，打开受信任的项目并开始对话。原生 VS Code 中要打开 Kiro 聊天，请另装 [Kiro for VS Code](https://open-vsx.org/extension/kiro/kiro-for-vscode)。仅使用 CLI 时可跳过。

也可[下载 VSIX](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/YuanhaoLiu.kiro-turn-notifier-1.0.1.vsix)，在本机扩展面板选择 **… → Install from VSIX…**。

## 查看提醒

通知只显示图标、会话标题和项目，SSH 项目附带主机标识。没有标题时显示短编号。通知不显示问题、命令或回复正文。

| 图标 | 含义 | 默认行为 |
| --- | --- | --- |
| ✅ | 正常完成 | 弹窗 |
| ⏹️ | 本轮结束，结果未知 | 弹窗 |
| 🔐 | 需要批准 | 弹窗 |
| ❓ | 等你回答 | 弹窗 |
| ⏳ | 等待操作，类型未知 | 弹窗 |
| ⚠️ | 失败或异常中止 | 弹窗 |
| 💬 | 本机 Crew 聊天有回复 | 开启 Crew 后弹窗 |
| 🚫 | 已取消 | 仅记录 |
| 🔀 | 子任务结束 | 仅记录 |

点状态栏的 **Kiro** 铃铛，选择 **最近会话** 查看本窗口最近 50 条记录。选择 **暂停提醒** 可同时暂停当前窗口的弹窗和声音。记录仍会保留，恢复时不会重放。

## 调整提醒

打开编辑器的标准设置，在搜索框输入 `@ext:YuanhaoLiu.kiro-turn-notifier`。也可在用户设置 JSON 中修改以下三项。

| 设置 | 默认值 | 使用方法 |
| --- | --- | --- |
| `kiroTurn.completion` | `always` | 完成、结果未知的结束和 Crew 回复。可选 `always` 始终弹窗、`background` 仅窗口在后台时弹窗、`history` 仅记录。 |
| `kiroTurn.sound` | `true` | 弹窗时播放本机提示音。取消勾选即可静音。连续事件间隔不到 800 毫秒时不重复响铃。 |
| `kiroTurn.hideTitle` | `false` | 打开后，通知和最近会话用短编号代替标题，仍显示项目和 SSH 主机。 |

审批、提问、等待操作和异常不受完成提醒模式影响。Linux 本机播放声音需要 paplay 或 pw-play 以及系统音效文件。点 **连接与诊断 → 测试通知** 试听。

首次升级时，如果原来明确关闭了标题显示，扩展会尝试保留这一选择。原先关闭完成提醒或只在后台提醒的偏好也会尝试迁移，优先保留已设置的新值。

## 连接与诊断

点状态栏铃铛，选择 **连接与诊断**。也可从命令面板运行 **Kiro Turn Notifier: 连接与诊断**。

- **监听状态** 展示会话数量、跳转能力和 Hook 信号数。收不到通知时也请检查编辑器勿扰模式。
- **SSH 会话目录** 只在 SSH 窗口显示。默认自动识别。如果项目位于 /opt 等路径，在远端终端运行 `echo "$HOME/.kiro/sessions"`，粘贴输出的绝对路径，留空恢复自动识别。超过 8 MiB 的远程日志仅跟踪状态，短轮次建议使用 Hook。
- **项目 Stop Hook** 默认不安装。通常使用文件监听加每 5 秒轮询。要增加第三种监听方式，请先确认项目所在机器能运行 Node.js，然后选择 **安装 Stop Hook**，检查项目 .kiro 下的配置和脚本，按需信任并新开会话。Hook 的空标记文件仅保留最近 128 个，含会话 ID、时间、随机值和可选轮次摘要。卸载前可选择 **移除 Stop Hook**。
- **本机 Crew** 默认关闭。开启后监听本机所有 Dashboard 聊天，仅当前窗口有效。数据目录默认按 KIROCREW_HOME 或 ~/.kiro/crew 自动识别，端口默认 5476。可在此修改目录与端口，留空恢复默认值。点 **打开 Crew** 在浏览器中查看聊天。

## 使用 CLI

在同一项目根目录运行 Kiro CLI v3。没有 Kiro 编辑器扩展时，受支持的会话可以直接点 **用 CLI 恢复**。同时使用两种方式时，可在 **最近会话** 中选择恢复方式。恢复会新建终端并运行 `kiro-cli chat --resume-id <ID>`，项目所在机器需能运行 kiro-cli。
