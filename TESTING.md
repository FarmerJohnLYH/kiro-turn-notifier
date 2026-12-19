# Kiro Turn Notifier 1.0.1 · 商店版

[使用说明](README.md) · [下载商店版 VSIX](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/YuanhaoLiu.kiro-turn-notifier-1.0.1.vsix)

提交包 SHA-256 为 `3a8832ac28111aa78e542d014e99aead43140ce41ec4f25d29ab8368ea946dba`。

- 从发布包清单核对三项标准用户设置和三项命令面板入口。运行时保留原有快捷键可用的命令 ID。
- Linux x64 隔离环境中，Kiro IDE 1.4.154、1.7.2 和 VS Code 1.147.0 均已从商店版 1.0.0 升级至发布包 1.0.1。比对已安装的脚本、图标与配置，三个编辑器内置 Node 运行时各通过 84 项测试。
- 通过模拟编辑器 API 验证默认响铃、手动静音、单按钮通知、无重复状态文字、图标、后台模式、标题隐藏、旧偏好迁移、SSH、CLI、Crew 和 Hook。未在实际图形会话中检查所有平台的字体及跳转落点。

---

# Kiro Turn Notifier 1.0.0 · 商店版

[使用说明](README.md) · [下载商店版 VSIX](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/YuanhaoLiu.kiro-turn-notifier-1.0.0.vsix)

扩展 ID 为 `YuanhaoLiu.kiro-turn-notifier`。商店提交包 SHA-256 为 `8d2a94d0f00180983cfcbb3d6927c92af6159118a2909ca569fd6c6f533b28ce`。

已从商店提交包解出代码，运行 77 项测试，全部通过。在 Linux x64 的 Kiro 1.7.2 和 VS Code 1.147.0 中分别安装，确认扩展 ID 和版本，逐字节核对脚本与图标。旧版 `local-preview.kiro-turn-notifier` 使用不同的扩展 ID，请先禁用或卸载，防止重复提醒。

---

## 历史版本 · Kiro Turn Notifier 1.0.0 · 本地预览版

[安装与使用](README.md) · [下载 1.0.0 VSIX](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/kiro-turn-notifier-1.0.0.vsix)

安装包 SHA-256 为 `7f676b3e226e8e32128401c857ddf5ed6413305ffc2d6712e101c56e3f4ee616`。

- 新旧 VSIX 解包对比，仅版本清单和使用说明有变化。扩展 ID、图标和所有运行脚本保持不变。
- 在 Linux x64 上，Kiro IDE 1.4.154、1.7.2 和 VS Code 1.147.0 均已从 0.3.0 升级至 1.0.0。安装后的脚本和图标与源码逐字节一致。
- 直接对 1.0.0 安装包解出的扩展运行测试，77 项通过，0 项失败，0 项跳过。

---

## 历史版本 · Kiro Turn Notifier 0.3.0 · 验证记录

[安装与使用](README.md) · [下载 VSIX](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/kiro-turn-notifier-0.3.0.vsix)

安装包 SHA-256 为 `fd7b7d6ff3ec16e752280273657652391ffdd2ce20243c53e8a959f38e174736`。

[GitHub Actions 首次跨平台运行](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/49248843021)中，Ubuntu 与 macOS 各通过 77 项，Windows 通过 76 项，跳过 1 项。后续版本测试会先尝试创建符号链接。可在 [Desktop compatibility](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/workflows/desktop.yml) 查看最近一次结果。

## 实测范围

| 环境 | 结果 |
| --- | --- |
| Debian 13 x64，Node 24.24.0 | 77 项通过。Node 测试覆盖率报告中扩展代码行覆盖 90.66%，分支覆盖 85.12%。单独进程执行的 Stop 脚本不计入这两个比例。 |
| Kiro IDE 1.4.154 和 1.7.2，VS Code 1.147.0，Linux x64 | 分别用编辑器 CLI 从 0.2.1 升级至 0.3.0 并列出版本。逐字节比较运行脚本和图标，忽略安装器添加的 `__metadata` 后清单一致。三套 Electron 内置 Node 运行时各通过 77 项测试。 |
| Kiro for VS Code 1.7.25 | 在 VS Code 的隔离配置中与通知扩展同时安装成功。 |
| Kiro CLI 3.10.2 | 从官方发行包校验 SHA-256 并运行帮助，确认支持 chat --resume-id。未登录账号，未恢复真实对话。 |
| OpenSSH / SFTP | Linux 本机回环，独立临时服务只读。用 SFTP 实现测试用的 workspace.fs 适配器。启动跳过旧消息，新增一条后模拟连接失败，恢复时在两个会话中各补到一条，重复的 Hook 被合并，共计 3 条。未启动真实编辑器 SSH 图形窗口。 |
| Stop Hook | 真实 Node 子进程读取合成输入，检查空标记、隐私过滤和无标准输出。配置、触发顺序和跨来源合并使用模拟的编辑器 API。 |
| Crew 和主题 | 测试合成 Dashboard 日志 300 条历史回复、重写、流式过滤和链接校验。模拟切换亮色、暗色、两种高对比度，检查文字与默认颜色。 |

1,000 个本机合成会话共 134,239,000 字节，启动读取 4,096,000 字节，历史提醒 0 条。连续五次空闲扫描没有读取日志内容。热会话十次检测延迟 120–122 毫秒，32 个并发会话均收到事件，耗时约 125 毫秒。这是单次本机记录，不代表网络或桌面弹窗延迟。

## 复跑

在仓库根目录使用 Node 24 执行以下命令。测试使用临时数据，Windows 仅在系统拒绝创建符号链接时跳过对应测试。

```sh
node --test --experimental-test-coverage tests/events.test.cjs tests/io.test.cjs tests/remote.test.cjs
node tests/bench.cjs
```

## 仍需实机验收

- Windows、macOS、Ubuntu 的桌面弹窗、提示音、主题呈现，以及实际登录后的 IDE、CLI 和 Crew 跳转落点。
- 在实际 SSH 窗口并行运行两个项目，断开再恢复连接，检查主机标签及单次提醒。编辑器重载会重建基线，不追补关闭期间的消息。
- 没有轮次 ID 时按同一会话 12 秒内一对一匹配 Hook 与日志。延迟过大或写入顺序异常时仍可能重复或漏报。只有 Hook 时不能判断成败。远端超限日志仅靠状态变化可能漏掉短轮次。

---

## 历史版本 · Kiro Turn Notifier 0.2.1 · 测试报告

**结论**　适合在本地 Kiro 1.x 试用。已验证 Linux 版命令行安装与升级、磁盘事件处理、跳转参数及提醒设置。真实聊天、桌面弹窗、Windows 音效与跳转落点仍需实机确认。安装及设置详见 [使用说明](extension/README.md)。

## 0.2.1 图标更新

Kiro IDE 1.4.154 Linux x64 已从 0.2.0 升级至 0.2.1。安装目录的图标与仓库中的 PNG 逐字节一致，VSIX 已声明图标及 MIT 许可。运行时 JavaScript 与 0.2.0 完全一致，复跑 59 项测试全部通过。新版 VSIX 的 SHA-256 为 `833f0cff0e205f12858915663bbd8db5f57b7c68c722defe1fe3f8c325a2feb2`。

## 0.2.0 测试基线

- 版本标识为 local-preview.kiro-turn-notifier@0.2.0。沿用原版 ID。安装包由 @vscode/vsce 4.1.1 生成，未签名，未发布。
- 初次测试包的 SHA-256 为 `18b103eccf8a27c449f4e1d4799837482d72f1bb6565b7cdff28dea7fde6e8e7`。
- 仓库根目录的 MIT 版 VSIX 已更新文档和许可元数据，四个运行时 JS 文件与初次测试包逐字节一致。已重新安装并复跑 59 项测试。该包的 SHA-256 为 `205223d6c79a66d24e1b530f21c9d510d0e478bb3f9fa5beeb89a40d358f0f69`。
- Linux x64，Kiro IDE 1.4.154，内置 kiroAgent 1.1.873。测试期间使用隔离的临时目录、合成会话数据，没有连接生产账户。原版回归结果在 tests/old.txt。

## 已复现并修复的问题

| 场景 | 0.1.0 | 0.2.0 |
| --- | --- | --- |
| 在两次结束标记间一次追加超过 1 MiB | 收到 1 条 | 收到 2 条 |
| 日志原子替换后只有新结束事件 | 收到 0 条 | 收到 1 条 |
| 回放历史恢复标记 | 多提醒 1 次 | 忽略恢复标记 |
| Linux 两个工作区仅大小写不同 | 对应相同目录 | 分开定位 |
| 多根工作区 | 分别计算目录 | 排序后合并路径计算目录 |

## 验证范围

- 官方 Kiro IDE 命令行完成 0.1.0 升级到 0.2.0、干净安装、列举版本、卸载后确认消失。安装后的四个 JS 文件与源码逐字节相同。安装时 CLI 输出了 Node 弃用警告 DEP0169，未影响结果。见 tests/install.txt。
- Node 24.24.0 和 Kiro 自带的 Node 24.22.1 各通过同一套 59 项测试，零跳过。另对安装出来的代码用内置 Node 连续复跑 3 轮，每轮 59/59。Node 统计四个运行时文件行覆盖率 98.96%、分支覆盖率 90.41%。详见 tests/results-node.txt、tests/results-kiro.txt 和 tests/installed-runs.txt。
- 真实文件系统测试包括新增与删除目录、文件替换、监听与轮询、跨块 UTF-8、120 会话共用事件 ID、500 轮随机切块与重复写入、大于 8 MiB 的分批读取。
- IDE API 和声音进程在自动化中模拟，验证回调、同后缀 ID、反向点击、失效通知、备用命令、错误处理和静音策略。未登录 Kiro 或自动点击实际 GUI。当前环境无法创建图形会话所需的 Unix 套接字。安装通过不能证明 Kiro 前端一定显示或跳转成功。

## 性能实测

在临时目录生成 1,000 个会话，共 134,239,000 字节。基准脚本 tests/bench.cjs 直接向日志追加事件，以监听器回调为终点。每列是一次运行，硬件、磁盘缓存和项目大小都会影响结果。

| 指标 | 调优前的开发版 | 最终源码 | 安装后用 Kiro 内置 Node |
| --- | ---: | ---: | ---: |
| 首次扫描 | 517.6 ms | 148.3 ms | 126.3 ms |
| 首次读取日志正文 | 125 MiB | 3.91 MiB | 3.91 MiB |
| 5 次空闲核对累计读取正文 | 0 B | 0 B | 0 B |
| 10 次活跃会话单次写入检测范围 | 121–123 ms | 120–122 ms | 120–124 ms |
| 32 个活跃会话并行触发至全部检测 | 135.1 ms | 129.2 ms | 131.8 ms |
| 历史误报 / 并行漏报 | 0 / 0 | 0 / 0 | 0 / 0 |

原始记录见 tests/before.json、after.json、installed-bench.json。调优前一列为本轮开发中间版本，供比较启动读取量。空闲扫描仍会查目录与文件元数据。未设单独监听的会话按默认 5 秒周期复查。基准未测量界面渲染或模型执行时间。

## 复跑

在源码根目录使用 Node.js 24，无需安装运行时依赖。

```sh
node --test --experimental-test-coverage tests/events.test.cjs tests/io.test.cjs
node tests/bench.cjs
```

Windows 无符号链接权限时会跳过一项符号链接测试。打包时进入 extension 目录，并执行下列命令。

```sh
npx --yes @vscode/vsce@4.1.1 package --no-dependencies
```

## 实机验收建议

1. 在本地受信任的工作区打开「检查监听状态」，核对会话数和已注册的跳转命令。第一次聊天完成后，选择「测试通知与跳转」。
2. 启动两个不同标题的聊天，在另一个编辑器标签等待两次通知，倒序点击。确认两次均到原聊天，且没有向聊天发送新消息。
3. 在需要批准或需要回答的场景，检查提醒只引导前往原界面。启用「仅后台」后切换窗口测试静音。Windows 工位若禁止 PowerShell，使用默认 popup。
4. 若未收到提示，检查 IDE 勿扰模式、Kiro Turn Notifier 输出和最近列表。Kiro 自身的操作系统通知可以独立出现。

## 1.0.2 — Local audio in Remote SSH

Run `node --test tests/events.test.cjs tests/io.test.cjs tests/remote.test.cjs`.
The regression suite covers the packaged PCM WAV, fixed local player arguments, Linux fallback after missing or failing players, throttling, and a Linux SSH session whose notification plays on a simulated macOS UI host. The UI extension does not run audio commands on the SSH server. Actual speakers and the user's live Kiro SSH window still require a manual test via 连接与诊断 → 测试通知.

## 1.0.3 — Volume and real SSH/audio integration

`kiroTurn.volume`: integer 0–100, default 60. PCM scaling is per notification, leaves the system mixer unchanged, and applies to every platform/player including fallback. Zero suppresses audio, not notifications.

Unit/regression: `node --test tests/events.test.cjs tests/io.test.cjs tests/remote.test.cjs` — 92 passed.

Real transport/audio test (Linux, OpenSSH and PulseAudio installed, non-root account):
```sh
bash tests/ssh-audio.integration.sh
```

The runner creates isolated loopback OpenSSH and PulseAudio services, uses real SSH commands to read/append fixture session logs, then runs the production listener, notification routing and native `paplay` with no injected audio player. A real PulseAudio monitor captures signed 16-bit samples from a 24 kHz mono null sink. On 2026-12-16: 38 SSH requests, four notifications, three successful native playbacks. Recorded peaks:

| Volume | Peak | Relative to full scale of the notification |
|---|---:|---:|
| 100% | 12520 | 100% |
| Default 60% | 7512 | 60.0% |
| 25% | 3130 | 25.0% |
| 0% | 0 | 0% |

The editor API is an integration adapter, not a real running Kiro/VS Code GUI. The sink verifies PCM delivered to a local audio server, not a physical speaker. Windows/macOS command routing and PCM gain are covered by automated tests, not physical playback.

## 1.0.4 — Four local notification sound styles

`kiroTurn.soundStyle`: `bell` (unchanged default), `soft`, `digital`, `chime`. All four are original mono 24 kHz, signed 16-bit PCM assets. The alternatives can be regenerated via `python scripts/generate-sounds.py`. All use the same volume scaling and local player fallback.

- 96/96 automated tests pass both in the source tree and against the unpacked, officially `vsce`-packaged VSIX.
- Real loopback OpenSSH + PulseAudio integration passes in both source and unpacked VSIX. Each run makes 66 SSH requests, receives seven notifications and captures six native `paplay` outputs. Waveform correlation is checked against the selected PCM, in addition to actual recorded peak and zero-volume silence.

Unpacked VSIX monitor results (60% volume):

| Style | PCM peak | Normalized waveform correlation |
|---|---:|---:|
| bell (default) | 7512 | 0.957 |
| soft | 7512 | 1.000 |
| digital | 7512 | 0.978 |
| chime | 7512 | 0.991 |

Bell at 100%/25% recorded peaks of 12520/3130, respectively. Chime at 0% produced entirely zero PCM. No real editor GUI or physical speaker was used.

## 1.1.0 — Workflow notifications

[VSIX](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/YuanhaoLiu.kiro-turn-notifier-1.1.0.vsix) · SHA-256 `b4e25de5fb1f1bdde017eee2a8f78247c27305389bd307deb496b87fbfe79584`

- `kiroTurn.notifyWorkflowSubsessions` defaults to `false`. The local and SSH readers inspect `session.json` before opening changed transcripts. Tests cover `_meta.kiro.workflow`, server roles `workflow-step` and `subagent`, and `createdReason: subagent`. Workflow progress in the parent, user-created branches, and final turns with no new user prompt stay visible. Crew checks the dashboard header for a creator.
- With 40 synthetic workflow children, the local listener read only the main transcript. The main result and follow-up each produced one popup and one sound. SSH tests cover hidden titles, large logs, opt-in during a session, and existing Stop markers with no transcript. If a bare Stop marker cannot be classified, the default mode waits for the session log. Legacy logs without any child markers retain normal turn detection.
- On Linux x64, `node --test tests/*.test.cjs` passed 107/107 against source and unpacked VSIX. The Kiro 1.7.54 command line upgraded a separate profile from 1.0.4 to 1.1.0. The installed scripts, settings, icon and audio matched the build. Its bundled Node 24.22.3 passed the same tests with `--preserve-symlinks` for the installed extension directory.
- `bash tests/ssh-audio.integration.sh` passed against source and unpacked VSIX. Each run used 89 real loopback SSH requests and read zero bytes from the workflow step transcript. Seven main notifications produced six local PulseAudio playbacks across the four styles and silence at 0% volume.
- Tests used synthetic conversations and an editor API adapter. Live signed-in workflows, GUI clicks and physical speakers were outside this run.
